import assert from "node:assert/strict";
import { test } from "node:test";

import { PENCIL_APPLY } from "./dom-to-pen.mjs";
import { pageFor, SCREEN_APPLY } from "./export-screen.mjs";

test("pageFor takes --page, else the first page whose glob matches the story id", () => {
  const pages = { Catalog: ["pages-collection--*", "pages-product--*"], Account: "pages-account--*" };
  assert.equal(pageFor("pages-product--artwork-proof", pages), "Catalog");
  assert.equal(pageFor("pages-account--orders", pages), "Account");
  assert.equal(pageFor("pages-homepage--populated", pages), null);
  assert.equal(pageFor("pages-account--orders", pages, "Elsewhere"), "Elsewhere");
  assert.equal(pageFor("a.b", { Dots: "a.b" }), "Dots");
  assert.equal(pageFor("axb", { Dots: "a.b" }), null);
});
import { PENCIL_ROOT } from "./pencil-root.mjs";

// pen.dev documents hold pages, and only pages may be the document's children.
const run = (snippet, pages) => {
  const inserted = [];
  const document = "document";
  const Pages = pages === null ? undefined : () => pages;
  const Insert = (parent, node) => inserted.push(parent) && "id";
  new Function("document", "Pages", "Insert", `${snippet};Insert(ROOT,{})`)(document, Pages, Insert);
  return inserted.at(-1);
};

test("ROOT is the active page, else the first, else the document", () => {
  assert.equal(run(PENCIL_ROOT, [{ id: "a" }, { id: "b", isActive: true }]), "b");
  assert.equal(run(PENCIL_ROOT, [{ id: "a" }, { id: "b" }]), "a");
  assert.equal(run(PENCIL_ROOT, null), "document");
});

test("no snippet inserts anything but a page into the document itself", () => {
  for (const snippet of [PENCIL_APPLY, SCREEN_APPLY]) {
    assert.ok(snippet.startsWith(PENCIL_ROOT));
    assert.doesNotMatch(snippet, /Insert\(document,(?!\{type:"page")/);
  }
});

// A document of pages, each a list of top-level nodes, run through SCREEN_APPLY.
const place = (pages, data) => {
  const doc = pages.map((p) => ({ ...p, type: "page", children: [...p.children] }));
  const ops = [];
  const nodes = () => doc.flatMap((p) => p.children.map((n) => [p, n]));
  const Get = (visit) => {
    for (const p of doc) {
      visit(p, { depth: 0 });
      for (const n of p.children) visit(n, { depth: 1, parentCtx: { node: p }, skipChildren() {} });
    }
  };
  const Insert = (parent, node) => {
    if (parent === "document") {
      doc.push({ id: `new-${node.name}`, name: node.name, type: "page", children: [] });
      return `new-${node.name}`;
    }
    const id = `screen-${ops.length}`;
    doc.find((p) => p.id === parent).children.push({ ...node, id });
    ops.push(["insert", parent, node.x, node.y]);
    return id;
  };
  const Delete = (id) => {
    for (const p of doc) p.children = p.children.filter((n) => n.id !== id);
    ops.push(["delete", id]);
  };
  let printed;
  new Function("document", "Pages", "Get", "Insert", "Delete", "SetVariables", "Print", "DS", SCREEN_APPLY)(
    "document",
    () => doc.map((p, i) => ({ id: p.id, name: p.name, isActive: i === 0 })),
    Get,
    Insert,
    Delete,
    () => {},
    (s) => (printed = JSON.parse(s)),
    JSON.stringify({ type: "x-screen", story: "s1", node: { name: "S1", width: 100 }, variables: {}, ...data }),
  );
  return { ops, printed, doc, nodes };
};
const screen = (id, story, x) => ({ id, name: id, x, y: 0, width: 100, metadata: { type: "x-screen", story } });

test("a screen replaces its last export in place on the same page", () => {
  const { ops } = place([{ id: "p1", name: "Home", children: [screen("a", "s1", 500), screen("b", "s2", 900)] }], {});
  assert.deepEqual(ops, [["delete", "a"], ["insert", "p1", 500, 0]]);
});

test("a named page is made when missing and the screen moves to it", () => {
  const { ops, printed } = place(
    [{ id: "p1", name: "Home", children: [screen("a", "s1", 500)] }],
    { page: "Catalog" },
  );
  assert.deepEqual(ops, [["delete", "a"], ["insert", "new-Catalog", 0, 0]]);
  assert.equal(printed.page, "new-Catalog");
});

test("a new screen goes right of the rightmost node on its page", () => {
  const { ops } = place(
    [
      { id: "p1", name: "Home", children: [screen("z", "s9", 5000)] },
      { id: "p2", name: "Catalog", children: [screen("b", "s2", 0), { id: "art", name: "Art", x: 300, y: 0, width: 400 }] },
    ],
    { page: "Catalog" },
  );
  assert.deepEqual(ops, [["insert", "p2", 900, 0]]);
});
