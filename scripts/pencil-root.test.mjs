import assert from "node:assert/strict";
import { test } from "node:test";

import { PENCIL_APPLY } from "./dom-to-pen.mjs";
import { SCREEN_APPLY } from "./export-screen.mjs";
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

test("no snippet inserts into the document itself", () => {
  for (const snippet of [PENCIL_APPLY, SCREEN_APPLY]) {
    assert.ok(snippet.startsWith(PENCIL_ROOT));
    assert.doesNotMatch(snippet, /Insert\(document\b/);
  }
});
