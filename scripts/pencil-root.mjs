/**
 * Where a top-level node goes in Pencil, as a snippet prefix for `execute`.
 *
 * pen.dev documents now have pages, and only pages may be children of the
 * document: `Insert(document, …)` fails with "Only pages can be children of
 * the document". `ROOT` is the active page (the first page, or the document
 * itself in a build without `Pages()`), and `TOP(c)` says whether a visited
 * node sits at the top of its page, which `!c.parentCtx` used to say.
 */
export const PENCIL_ROOT =
  `const ROOT=typeof Pages==="function"?((Pages().find((p)=>p.isActive)||Pages()[0]||{}).id||document):document;` +
  `const TOP=(c)=>!c.parentCtx||c.parentCtx.node.type==="page";`;
