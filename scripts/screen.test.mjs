import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  applyOverrides,
  cropFill,
  fillRasters,
  instanceMatcher,
  libraryComponents,
  matchInstance,
  positionals,
  rowLayout,
} from "./screen.mjs";

// A library as the sync writes it: a base frame with metadata, a variant that
// is an instance of it, and a card with a slot.
const LIB = {
  children: [
    {
      type: "frame",
      id: "sec",
      metadata: { type: "ds-section", id: "button" },
      children: [
        {
          type: "frame",
          id: "B0",
          name: "Button/Default",
          reusable: true,
          context: "<Button />\nsrc/button.tsx\nStorybook: x\nVariant: (default)",
          metadata: { type: "ds", id: "button", variant: {}, base: true },
          fill: "$--color-primary",
          padding: [8, 16],
          children: [
            { type: "icon", id: "ic", name: "Leading Icon", icon: "plus", width: 16, height: 16 },
            { type: "text", id: "tx", name: "Label", content: "Button", fill: "$--color-primary-foreground" },
          ],
        },
        {
          type: "ref",
          id: "B1",
          ref: "B0",
          name: "Button/Ghost",
          reusable: true,
          context: "<Button variant=\"ghost\" />\nsrc/button.tsx\nStorybook: x\nVariant: variant=ghost",
          fill: "#00000000",
          descendants: { tx: { fill: "$--color-foreground" } },
        },
        {
          type: "frame",
          id: "C0",
          name: "Card/Default",
          reusable: true,
          context: "<Card />\nsrc/card.tsx\nStorybook: y\nVariant: (default)",
          metadata: { type: "ds", id: "card", variant: {}, base: true },
          layout: "vertical",
          stroke: "$--color-border",
          children: [
            { type: "frame", id: "slot", name: "Content", context: "card-content", slot: ["@button"], layout: "vertical", children: [] },
          ],
        },
      ],
    },
  ],
};

describe("libraryComponents", () => {
  const lib = libraryComponents(LIB, "ds");

  test("expands a variant to its base with the overrides applied", () => {
    const ghost = lib.button.find((c) => c.id === "B1");
    assert.equal(ghost.key, "variant=ghost");
    assert.equal(ghost.base, false);
    assert.equal(ghost.tree.fill, "#00000000");
    assert.equal(ghost.tree.children[1].fill, "$--color-foreground");
    // The base is untouched.
    assert.equal(lib.button.find((c) => c.id === "B0").tree.children[1].fill, "$--color-primary-foreground");
  });

  test("files components under their registry id", () => {
    assert.deepEqual(Object.keys(lib).sort(), ["button", "card"]);
  });

  test("applyOverrides replaces a layer an override gives a type", () => {
    const tree = applyOverrides(LIB.children[0].children[0], {
      descendants: { ic: { type: "text", content: "+" } },
    });
    assert.deepEqual(tree.children[0], { type: "text", content: "+", id: "ic" });
  });
});

describe("matchInstance", () => {
  const lib = libraryComponents(LIB, "ds");
  const drawnButton = (fill, text) => ({
    type: "frame",
    name: "button",
    fill,
    padding: [8, 16],
    x: 12,
    y: 4,
    children: [{ type: "text", name: "Label", content: text, fill: "$--color-foreground" }],
  });

  test("overrides what differs and hides a layer the element lacks", () => {
    const { node, cost } = matchInstance(lib.button[1], drawnButton("#00000000", "Save"), { alias: "u" });
    assert.equal(node.ref, "u:B1");
    assert.equal(node.name, "Button");
    assert.equal(node.x, 12);
    assert.deepEqual(node.descendants, {
      "u:ic": { enabled: false },
      "u:tx": { content: "Save" },
    });
    assert.equal(cost, 2);
  });

  test("a borderless element fits a component with an aligned border", () => {
    const bordered = libraryComponents(
      {
        children: [
          {
            type: "frame",
            id: "O0",
            name: "Button/Outline",
            reusable: true,
            context: "<Button />\nsrc/button.tsx\nStorybook: x\nVariant: variant=outline",
            metadata: { type: "ds", id: "button", variant: {}, base: true },
            stroke: "$--color-border",
            strokeWidth: 1,
            strokeAlignment: "inner",
            children: [{ type: "text", id: "tx", name: "Label", content: "Button" }],
          },
        ],
      },
      "ds",
    );
    const drawn = { type: "frame", name: "button", children: [{ type: "text", name: "Label", content: "Save" }] };
    const { node } = matchInstance(bordered.button[0], drawn, { alias: "u" });
    assert.equal(node.stroke, "#00000000");
    assert.equal(node.strokeWidth, 0);
    assert.equal(node.strokeAlignment, undefined);
  });

  test("the matcher picks the variant with the fewest overrides", () => {
    const report = {};
    const match = instanceMatcher(lib, { alias: "u", report });
    const node = match({ ds: "button" }, drawnButton("#00000000", "Save"), { slotChildren: () => [] });
    assert.equal(node.ref, "u:B1");
    assert.deepEqual(report.instances, { button: 1 });
  });

  test("a layer the component doesn't have means no match, drawn by hand", () => {
    const drawn = drawnButton("$--color-primary", "Save");
    drawn.children.push({ type: "frame", name: "Badge", children: [] });
    assert.equal(matchInstance(lib.button[0], drawn, { alias: "u" }), null);
    const report = {};
    assert.equal(instanceMatcher(lib, { alias: "u", report })({ ds: "button" }, drawn, { slotChildren: () => [] }), null);
    assert.deepEqual(report.drawn, { button: 1 });
    assert.equal(instanceMatcher(lib, { alias: "u", report })({ ds: "unknown" }, drawn, { slotChildren: () => [] }), null);
    assert.equal(report.drawn.unknown, 1);
  });

  test("a slot takes the element's content", () => {
    const content = [{ type: "ref", ref: "u:B0" }];
    const drawn = {
      type: "frame",
      name: "div",
      layout: "vertical",
      stroke: "$--color-border",
      children: [{ type: "frame", name: "Content", layout: "vertical", width: 320, children: [{ type: "text", name: "Label", content: "x" }] }],
    };
    const { node } = matchInstance(lib.card[0], drawn, { alias: "u", slotChildren: () => content });
    assert.deepEqual(node.descendants, { "u:slot": { width: 320, children: content } });
  });

  test("an element drawn as its text matches a component wrapping one text", () => {
    const label = {
      children: [
        {
          type: "frame",
          id: "L0",
          name: "Label/Default",
          reusable: true,
          context: "<Label />\nsrc/label.tsx\nStorybook: z\nVariant: (default)",
          metadata: { type: "ds", id: "label", variant: {}, base: true },
          children: [{ type: "text", id: "lt", name: "Label", content: "Label" }],
        },
      ],
    };
    const lib2 = libraryComponents(label, "ds");
    const { node } = matchInstance(lib2.label[0], { type: "text", name: "Label", content: "Email", x: 0, y: 0 }, { alias: "u" });
    assert.deepEqual(node.descendants, { "u:lt": { content: "Email" } });
  });
});

describe("native screens", () => {
  test("a raster box is filled with its own crop of the screen's PNG", () => {
    const fill = cropFill({ x: 100, y: 50, w: 200, h: 100 }, { w: 1000, h: 500 }, "./screens/s.png");
    assert.deepEqual(fill, {
      type: "image",
      enabled: true,
      url: "./screens/s.png",
      mode: "stretch",
      transform: [5, 0, 0, 5, -0.5, -0.5],
    });
    // The crop maps the box's corners onto the unit square.
    const [a, , , d, e, f] = fill.transform;
    assert.equal(a * (100 / 1000) + e, 0);
    assert.equal(a * (300 / 1000) + e, 1);
    assert.equal(d * (150 / 500) + f, 1);
  });

  test("only boxes marked raster, with a size, get an image", () => {
    const tree = {
      kind: "element",
      w: 1000,
      h: 500,
      children: [
        { kind: "element", raster: true, x: 0, y: 0, w: 10, h: 10, children: [] },
        { kind: "element", raster: true, x: 0, y: 0, w: 0, h: 10, children: [] },
        { kind: "text", x: 0, y: 0, w: 10, h: 10 },
      ],
    };
    const out = fillRasters(tree, "./a.png");
    assert.equal(out.children[0].image.url, "./a.png");
    assert.equal(out.children[1].image, undefined);
    assert.equal(out.children[2].image, undefined);
    assert.equal(tree.children[0].image, undefined, "the input is left alone");
  });

  test("--all lays screens out a row per group, in first-seen order", () => {
    const at = rowLayout(
      [
        { key: "a", group: "Pages", width: 100, height: 50 },
        { key: "b", group: "Windows", width: 40, height: 30 },
        { key: "c", group: "Pages", width: 100, height: 80 },
      ],
      10,
    );
    assert.deepEqual(at.get("a"), { x: 0, y: 0 });
    assert.deepEqual(at.get("c"), { x: 110, y: 0 });
    assert.deepEqual(at.get("b"), { x: 0, y: 100 });
  });

  test("ids are the arguments that aren't flags or a flag's value", () => {
    assert.deepEqual(positionals(["page.a", "--to", "x.pen", "--headless", "page.b", "--assets", "dir"]), ["page.a", "page.b"]);
    assert.deepEqual(positionals(["--all", "--to", "x.pen"]), []);
  });
});
