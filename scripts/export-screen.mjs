/**
 * Export a story as a Pencil screen built from the library's components.
 *
 *   node $DS/export-screen.mjs <story id> --to design/app/orders.pen          # into the open app
 *   node $DS/export-screen.mjs <story id> --to design/app/orders.pen --headless
 *   node $DS/export-screen.mjs <story id> --json                               # the node, not pushed
 *   node $DS/export-screen.mjs --all --to design/app.pen --headless            # every source screen
 *
 * A repo with `source` in its config names screens, not stories: its
 * `source.screen` command writes one screen's laid-out tree (and a PNG of the
 * same frame, which fills the tree's `raster` boxes: pictures, thumbnails,
 * GPU surfaces), and `source.screens` lists them for `--all`, which lays them
 * out a row per group. Each screen's PNG is kept beside the design file, in
 * `screens/` (`--assets` names another folder).
 *
 * Renders the story (any story: a page, a panel, a dialog) in headless
 * Chromium under each Storybook theme and converts the whole render. Each
 * element with `data-ds` becomes an instance of the closest variant of that
 * library component (`screen.mjs`), overriding what differs; a slot takes the
 * element's content. Elements no component fits are drawn, bound to the token
 * variables like a synced component's layers.
 *
 * The target file must import the library (pen-sync.config.json → pen); a
 * headless run imports it when it doesn't. The screen replaces the one exported
 * from the same story before (`<prefix>-screen` metadata), in its place;
 * otherwise it goes to the right of the rightmost node on its page. The page is
 * `--page <name>`, else the config's `pages` entry whose story-id glob matches,
 * else the page of the earlier export, else the active one; a named page the
 * file lacks is added, and an earlier export on another page moves to it.
 * Options: `--name`, `--selector` (default `#storybook-root`),
 * `--width`/`--height` (the viewport, default 1440×900), `--storybook`,
 * `--app`, `--at x,y`, `--page`.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";

import { config, globalsParam, repo, source, storyThemes } from "./config.mjs";
import { convertInstance, snapshotMatrix, variableIndex } from "./dom-to-pen.mjs";
import { isMain } from "./main.mjs";
import { call, openShell, parseResult } from "./pen-sync.mjs";
import { toPencilVariables, toSnippets, themeTuple } from "./pencil-variables.mjs";
import { iconLists, knownIcons, pickNames, renameIcons } from "./icons.mjs";
import { fillPictures, fillRasters, instanceMatcher, libraryComponents, positionals, rowLayout } from "./screen.mjs";
import { expandIcons, screenOf, screensOf } from "./source-command.mjs";
import { themeReady } from "./themes.mjs";
import { EXT } from "./tokens-lib.mjs";
import { PENCIL_ROOT } from "./pencil-root.mjs";

/**
 * The import alias a design file gives the library, from its `imports`
 * (`{ alias: relative path }`), or null when it doesn't import it.
 */
export function libraryAlias(target, library) {
  if (!existsSync(target)) return null;
  const { imports = {} } = JSON.parse(readFileSync(target, "utf8"));
  const want = resolve(library);
  for (const [alias, path] of Object.entries(imports))
    if (resolve(dirname(target), path) === want) return alias;
  return null;
}

/**
 * Runs in Pencil: put the screen on its page (`D.page` by name, made when the
 * document lacks it; else the page the last export of the story is on; else
 * the active page), where that export was, or right of the rightmost node on
 * the page. An export on another page moves to this one. The old one goes
 * first: the two can share node ids.
 */
export const SCREEN_APPLY = `${PENCIL_ROOT}const D=JSON.parse(DS);const W=(n)=>typeof n.width==="number"?n.width:1600;
const PGS=typeof Pages==="function"?Pages():null;
const want=D.page&&PGS?((PGS.find((p)=>p.name===D.page)||{}).id||Insert(document,{type:"page",name:D.page})):null;
let old=null,oldPg=null;const tops=[];
Get((n,c)=>{if(n.type==="page"||!TOP(c))return undefined;const pg=c.parentCtx?c.parentCtx.node.id:ROOT;const m=n.metadata;if(m&&m.type===D.type&&m.story===D.story&&!old){old=n;oldPg=pg}tops.push([pg,n]);if(c.skipChildren)c.skipChildren();return undefined});
const target=want||oldPg||ROOT;let last=null;
for(const [pg,n] of tops)if(pg===target&&n!==old&&(!last||n.x+W(n)>last.x+W(last)))last=n;
const at=old&&oldPg===target?{x:old.x,y:old.y}:D.at?D.at:last?{x:last.x+W(last)+200,y:last.y}:{x:0,y:0};
if(Object.keys(D.variables).length)SetVariables(D.variables);
if(old)Delete(old.id);const id=Insert(target,{...D.node,...at});
Print(JSON.stringify({screen:id,replaced:Boolean(old),page:target}));`;

/** The page a story's screen goes on: `--page`, else the first `pages` entry with a glob matching its id. */
export function pageFor(key, pages, flagPage) {
  if (flagPage) return flagPage;
  for (const [page, globs] of Object.entries(pages ?? {}))
    for (const glob of [globs].flat()) {
      const re = new RegExp(`^${glob.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
      if (re.test(key)) return page;
    }
  return null;
}

const flagOf = (args) => (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

const slugOf = (key) => key.replace(/[^a-z0-9]+/gi, "-");

/** A story rendered in headless Chromium under each theme: `{ key, trees, name, context }`. */
async function renderStory(storyId, themes, flag) {
  const { chromium } = createRequire(join(repo, config.playwright))("playwright");
  const storybook = (flag("--storybook") ?? config.storybook).replace(/\/$/, "");
  const entries = (await (await fetch(`${storybook}/index.json`)).json()).entries;
  const story = entries[storyId];
  if (!story) throw new Error(`Storybook has no story ${storyId}`);
  const selector = flag("--selector") ?? "#storybook-root";
  const browser = await chromium.launch();
  const trees = {};
  const skipped = [];
  try {
    const page = await browser.newPage({
      viewport: { width: Number(flag("--width") ?? 1440), height: Number(flag("--height") ?? 900) },
    });
    for (const theme of themes) {
      await page.goto(
        `${storybook}/iframe.html?id=${storyId}&viewMode=story&globals=${globalsParam(theme.storybook)}`,
      );
      // Rendered: an element child with a size (Storybook puts a script there first).
      await page.waitForFunction(
        (sel) =>
          [...(document.querySelector(sel)?.children ?? [])].some(
            (el) => el.tagName !== "SCRIPT" && el.getBoundingClientRect().height > 0,
          ),
        selector,
      );
      // A story's play function (fill a form, pick an option) runs after the
      // first render: the screen is the state it leaves the story in.
      await page
        .waitForFunction(
          () => {
            const phase = window.__STORYBOOK_PREVIEW__?.currentRender?.phase;
            return !phase || ["played", "completed", "finished", "errored", "aborted"].includes(phase);
          },
          null,
          { timeout: 30_000 },
        )
        .catch(() => console.warn(`  ${storyId}: its play function still runs after 30 s; drew it as it was`));
      // A play function that clicked far down the page left it scrolled: a
      // screen is the page from its top, where a sticky header sits.
      await page.evaluate(() => window.scrollTo(0, 0));
      // A story that pins its own theme (`globals: { designTheme: "hodges" }`)
      // never renders the others: draw it under the themes it does render.
      const ready = await page
        .waitForFunction(
          themeReady,
          { html: theme.html, others: config.themes.map((t) => t.html) },
          { timeout: theme === themes[0] ? 30_000 : 5_000 },
        )
        .then(
          () => true,
          (error) => {
            if (theme === themes[0]) throw error;
            return false;
          },
        );
      if (!ready) {
        skipped.push(theme.key);
        continue;
      }
      await page.evaluate(async () => {
        // A story that focuses a control would draw its focus ring into the screen.
        document.activeElement?.blur?.();
        await document.fonts.ready;
        // Lazy pictures (`loading="lazy"`) may not have loaded yet: load them
        // all, so the screen shows what the page shows once it settles.
        await Promise.all(
          [...document.images].map((img) => {
            img.loading = "eager";
            return img.complete
              ? null
              : new Promise((done) => {
                  img.addEventListener("load", done, { once: true });
                  img.addEventListener("error", done, { once: true });
                  setTimeout(done, 5000);
                });
          }),
        );
        for (const animation of document.getAnimations()) {
          if (animation.effect?.getComputedTiming().endTime === Infinity) {
            animation.pause();
            animation.currentTime = 0;
          } else animation.finish();
        }
        await new Promise((r) => setTimeout(r, 300));
      });
      const snapshot = await page.evaluate(snapshotMatrix, {
        id: "screen",
        screen: selector,
        fontAliases: config.fonts,
      });
      if (!snapshot.screen) throw new Error(`${storyId}: nothing at ${selector}`);
      trees[theme.key] = await rasterizeSvgPictures(page, snapshot.screen);
    }
  } finally {
    await browser.close();
  }
  if (skipped.length)
    console.warn(`  ${storyId}: renders only its own theme; drew it for ${skipped.join(", ")}`);
  for (const key of skipped) trees[key] = trees[themes[0].key];
  return {
    key: storyId,
    trees,
    name: flag("--name") ?? `${story.title.split("/").pop()} / ${story.name}`,
    context: `Storybook: ${storyId}\n${story.importPath}`,
  };
}

/**
 * `tree` with each SVG picture's `src` swapped for a PNG data URL the page
 * draws at twice its box: Pencil can't fill a shape with an SVG file.
 */
async function rasterizeSvgPictures(page, tree) {
  const svgs = [];
  const find = (n) => {
    if (n.src && /\.svg(\?|#|$)|^data:image\/svg/i.test(n.src)) svgs.push(n);
    for (const c of n.children ?? []) find(c);
  };
  find(tree);
  for (const n of svgs) {
    const png = await page
      .evaluate(
        async ({ src, w, h }) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          img.src = src;
          await img.decode();
          // At its own aspect, so the fill fits it as `object-fit` does.
          const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : w / h;
          const width = Math.min(w, h * ratio) * 2;
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(width));
          canvas.height = Math.max(1, Math.round(width / ratio));
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL("image/png");
        },
        { src: n.src, w: n.w, h: n.h },
      )
      .catch(() => null);
    if (png) n.src = png;
  }
  return tree;
}

/**
 * A screen of a `source` repo, written by `source.screen` under each theme:
 * `{ key, trees, name, context, group }`. Its PNG (the first theme's) is
 * copied to `assets` and the tree's raster boxes are filled from it, by a
 * path relative to the design file `target`.
 */
function renderSource(id, themes, { target, assets }) {
  const trees = {};
  let meta = null;
  for (const theme of themes) {
    const shot = theme === themes[0] && target ? join(assets, `${slugOf(id)}.png`) : null;
    const screen = screenOf(source.screen, id, theme.key, repo, shot);
    meta ??= screen;
    let tree = expandIcons(screen.screen);
    if (shot && screen.shot) {
      const url = relative(dirname(target), shot).split("\\").join("/");
      tree = fillRasters(tree, url.startsWith(".") ? url : `./${url}`);
    }
    trees[theme.key] = tree;
  }
  return {
    key: id,
    trees,
    name: meta.name ?? id,
    group: meta.group,
    context: `${meta.context ?? ""}\nScreen: ${id}`.trim(),
  };
}

/** A rendered screen converted: `{ screen, variables, report, summary }`. */
function buildScreen(rendered, { themes, index, library, alias, libVariables, canonical, reuse }) {
  const report = { class: 0, value: 0, alias: 0, literal: 0, scoped: 0, warnings: [] };
  const { trees } = rendered;
  const shapeOf = (n) =>
    n.kind === "element" ? `${n.tag}(${n.children.map(shapeOf).join(",")})` : n.kind;
  const [first] = index.themes;
  for (const t of index.themes)
    if (shapeOf(trees[t]) !== shapeOf(trees[first])) {
      report.warnings.push(`renders differently under ${t}; drew ${first}`);
      trees[t] = trees[first];
    }
  // A paint the library already scoped to a component (`--ds-button-2`) reuses
  // that variable, with the same values, rather than minting one per screen.
  const scopedMap = new Map();
  const scoped = {
    byValues: {
      get: (sig) => scopedMap.get(sig) ?? reuse.get(sig),
      set: (sig, name) => scopedMap.set(sig, name),
      get size() {
        return scopedMap.size;
      },
    },
    variables: {},
  };
  const node = convertInstance(trees, {
    index,
    id: `screen-${slugOf(rendered.key)}`,
    scoped,
    report,
    slots: {},
    instanceOf: instanceMatcher(library, { alias, report, same: (v) => canonical.get(v) ?? v }),
  });
  const screen = {
    ...node,
    // A screen is a window: what spills past its edge isn't seen.
    clip: true,
    name: rendered.name,
    context: rendered.context,
    metadata: { type: `${config.metadataPrefix}-screen`, story: rendered.key },
  };
  const tuples = Object.fromEntries(themes.map((t) => [t.key, themeTuple(t)]));
  const variables = Object.fromEntries(
    Object.entries(scoped.variables).map(([n, values]) => [
      n,
      {
        type: "color",
        value: Object.entries(values).map(([key, value]) => ({ value, theme: tuples[key] })),
      },
    ]),
  );
  // The library's scoped variables the screen reused go along with it.
  for (const name of new Set(JSON.stringify(screen).match(/\$--ds-[\w-]+/g) ?? [])) {
    const bare = name.slice(1);
    if (!(bare in variables) && libVariables[bare]) variables[bare] = libVariables[bare];
  }
  const instances = Object.values(report.instances).reduce((a, b) => a + b, 0);
  const drawn = Object.entries(report.drawn).sort((a, b) => b[1] - a[1]);
  const summary =
    `${rendered.name}: ${instances} instances of ${Object.keys(report.instances).length} components` +
    (drawn.length ? `; drawn by hand: ${drawn.map(([id, n]) => `${id}×${n}`).join(", ")}` : "");
  return { screen, variables, report, summary, first: trees[first] };
}

async function main(args) {
  const flag = flagOf(args);
  const all = args.includes("--all");
  const ids = positionals(args);
  if (all === Boolean(ids.length))
    throw new Error("usage: export-screen.mjs (<story or screen id>… | --all) (--to <file.pen> [--headless] | --json) [--name …]");
  if (all && !source?.screens) throw new Error("--all needs `source.screens` in pen-sync.config.json");
  const toFlag = flag("--to");
  const target = toFlag ? resolve(toFlag) : null;
  const libraryPath = join(repo, config.pen);
  const headless = args.includes("--headless");
  const assets = resolve(flag("--assets") ?? (target ? join(dirname(target), "screens") : "."));

  const tokens = JSON.parse(readFileSync(join(repo, config.tokens), "utf8"));
  const themes = storyThemes.map((theme) => ({
    ...theme,
    pencil:
      tokens.$extensions[EXT].themes.find((t) => t.key === theme.key)?.pencil ?? theme.pencil,
  }));
  const variables = toPencilVariables(tokens).variables;
  const index = variableIndex(variables, themes, config.aliasOrder, tokens.$extensions[EXT].fontStandIns);

  // The alias the target gives the library; a headless run adds the import first.
  let alias = target ? libraryAlias(target, libraryPath) : "lib";
  if (target && !alias) {
    if (!headless)
      throw new Error(
        `${relative(repo, target)} doesn't import ${config.pen}: import it in Pencil, or run with --headless`,
      );
    // A new design file starts as an empty canvas.
    const shell = openShell(existsSync(target) ? ["-i", target, "-o", target] : ["-o", target]);
    await shell.ready;
    await shell.send(call("import_library", { path: libraryPath }));
    await shell.send("save()");
    await shell.close();
    alias = libraryAlias(target, libraryPath);
    if (!alias) throw new Error(`importing ${config.pen} into ${relative(repo, target)} failed`);
  }
  const libDoc = JSON.parse(readFileSync(libraryPath, "utf8"));
  const library = libraryComponents(libDoc, config.metadataPrefix);
  const libVariables = libDoc.variables ?? {};
  const keyOf = (theme) => themes.find((t) => JSON.stringify(themeTuple(t)) === JSON.stringify(theme))?.key;
  const reuse = new Map();
  const canonical = new Map();
  for (const [name, def] of Object.entries(libVariables)) {
    if (!name.startsWith("--ds-") || def.type !== "color" || !Array.isArray(def.value)) continue;
    const values = Object.fromEntries(
      def.value.map((v) => [keyOf(v.theme), v.value]).filter(([k]) => k),
    );
    if (Object.keys(values).length !== themes.length) continue;
    const ordered = Object.fromEntries(index.themes.map((t) => [t, values[t]]));
    const signature = JSON.stringify(ordered);
    // Several library variables can share values: the first named keeps them all.
    if (!reuse.has(signature)) reuse.set(signature, name);
    canonical.set(`$${name}`, `$${reuse.get(signature)}`);
  }
  const ctx = { themes, index, library, alias, libVariables, canonical, reuse };

  const keys = all ? screensOf(source.screens, repo).map((s) => s.id) : ids;
  if (ids.length > 1 && flag("--name")) throw new Error("--name names one screen");
  if (target) mkdirSync(assets, { recursive: true });
  const render = (key) =>
    source?.screen ? renderSource(key, themes, { target, assets }) : renderStory(key, themes, flag);

  if (!target || args.includes("--json")) {
    for (const key of keys) {
      const built = buildScreen(await render(key), ctx);
      console.log(JSON.stringify({ screen: built.screen, variables: built.variables, report: built.report }, null, 2));
      console.error(built.summary);
    }
    return;
  }
  // A story's pictures (product photos, logos), saved once each beside the
  // design file under `assets`, by content, so a re-export reuses the file.
  const pictures = new Map();
  // A picture the app already ships (its `public/` folder, served by
  // Storybook's static dirs) is referenced where it lives, not copied.
  let shipped = null;
  const shippedFile = (digest) => {
    if (!shipped) {
      shipped = new Map();
      const walk = (dir) => {
        if (!existsSync(dir)) return;
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const path = join(dir, entry.name);
          if (entry.isDirectory()) walk(path);
          else if (/\.(png|jpe?g|webp|gif|avif)$/i.test(entry.name))
            shipped.set(createHash("sha1").update(readFileSync(path)).digest("hex"), path);
        }
      };
      walk(join(repo, config.package, "public"));
    }
    return shipped.get(digest) ?? null;
  };
  const EXTS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg", "image/avif": "avif" };
  const savePicture = (src) => {
    if (!pictures.has(src))
      pictures.set(
        src,
        (async () => {
          try {
            const response = await fetch(src);
            if (!response.ok) return null;
            const type = (response.headers.get("content-type") ?? "").split(";")[0].trim();
            const ext = EXTS[type];
            if (!ext) return null;
            const bytes = Buffer.from(await response.arrayBuffer());
            const digest = createHash("sha1").update(bytes).digest("hex");
            let file = shippedFile(digest);
            if (!file) {
              file = join(assets, `${digest.slice(0, 16)}.${ext}`);
              if (!existsSync(file)) writeFileSync(file, bytes);
            }
            const url = relative(dirname(target), file).split("\\").join("/");
            return url.startsWith(".") ? url : `./${url}`;
          } catch {
            return null;
          }
        })(),
      );
    return pictures.get(src);
  };
  const at = flag("--at")?.split(",").map(Number);
  const shell = openShell(headless ? ["-i", target, "-o", target] : ["-a", flag("--app") ?? "desktop", "-i", target]);
  await shell.ready;
  let failed = 0;
  try {
    // The screens' layers bind to the token variables, so the file needs them.
    for (const snippet of toSnippets(tokens, 4)) {
      const result = parseResult(await shell.send(call("execute", { description: "Set token variables", input: snippet })));
      if (!result.ok) throw new Error(result.text);
    }
    const built = [];
    for (const key of keys) {
      try {
        const rendered = await render(key);
        for (const [theme, tree] of Object.entries(rendered.trees))
          rendered.trees[theme] = await fillPictures(tree, savePicture);
        built.push({ ...buildScreen(rendered, ctx), key, group: rendered.group });
      } catch (e) {
        failed += 1;
        console.error(`✗ ${key}: ${e.message}`);
      }
    }
    for (const b of built) b.page = pageFor(b.key, config.pages, flag("--page"));
    // A row per group, laid out page by page: every page starts at the origin.
    const places = new Map();
    if (all)
      for (const page of new Set(built.map((b) => b.page)))
        for (const [key, place] of rowLayout(
          built
            .filter((b) => b.page === page)
            .map((b) => ({ key: b.key, group: b.group, width: b.first.w, height: b.first.h })),
        ))
          places.set(key, place);
    for (const b of built) {
      // Icons by a name this Pencil knows (Lucide keeps older names as aliases).
      const lists = iconLists(b.first);
      if (lists.length) renameIcons(b.screen, pickNames(lists, await knownIcons(shell, lists.flat())));
      const place = places.get(b.key) ?? (at ? { x: at[0], y: at[1] } : null);
      const data = {
        type: `${config.metadataPrefix}-screen`,
        story: b.key,
        node: b.screen,
        variables: b.variables,
        ...(b.page ? { page: b.page } : {}),
        ...(place ? { at: place } : {}),
      };
      // Pencil mints random ids, which in a large file can collide with one
      // it has ("Another node with id … already exists"); a retry mints others.
      let result;
      let errors = "";
      for (let attempt = 0; attempt < 4; attempt++) {
        result = parseResult(
          await shell.send(
            call("execute", {
              description: `Export screen ${b.screen.name}`,
              input: `const DS=${JSON.stringify(JSON.stringify(data))};${SCREEN_APPLY}`,
            }),
          ),
        );
        errors = shell.takeErrors();
        if (result.ok || !/already exists/.test(`${result.text}${errors}`)) break;
      }
      if (!result.ok) {
        failed += 1;
        console.error(`✗ ${b.key}: ${result.text}\n${errors}`);
        continue;
      }
      console.log(`✓ ${b.summary}`);
      for (const w of new Set(b.report.warnings)) console.error(`  ${w}`);
    }
    if (headless || args.includes("--save")) await shell.send("save()");
  } finally {
    await shell.close();
  }
  if (failed) process.exitCode = 1;
}

if (isMain(import.meta.url)) await main(process.argv.slice(2));
