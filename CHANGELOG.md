## v0.7.3 (2026-12-17)

### Fix

- drop an old section that only its own preview still uses (#7)

## v0.7.2 (2026-12-16)

### Fix

- keep pinned, spaced, stacked and fixed layers where the browser puts them (#6)

## v0.7.1 (2026-12-16)

### Fix

- draw screens and components much closer to the browser (#5)

## v0.7.0 (2026-12-16)

### Feat

- export screens onto the pages of pen.dev documents, closer to the render (#4)

## v0.6.0 (2026-11-28)

### Feat

- export a native app's screens through source commands (#3)

## v0.5.0 (2026-11-12)

### Feat

- export stories as screens built from library instances (#2)

## v0.4.0 (2026-11-06)

### Feat

- mirror components that don't render in a browser (#1)

## v0.3.2 (2026-11-03)

### Fix

- resolve typography roles applied by Tailwind @utility classes

## v0.3.1 (2026-11-03)

### Fix

- download the pinned tag instead of cloning it, atomically

## v0.3.0 (2026-11-03)

### Feat

- run straight from Claude Code's plugin cache

## v0.2.1 (2026-11-03)

### Fix

- run the scripts when installed behind a symlinked node_modules

## v0.2.0 (2026-11-03)

### Feat

- first public release: code → Pencil sync through the pen.dev CLI (`pen-sync.mjs`), token
  export, generated default variant matrices, polish loop (`polish-shots`, `polish-diff`),
  design → code diff (`pen-diff`), node inspection (`pen-inspect`), library reference
  (`pen-library`), variant usage report, `init` with the React kit templates, a bundled
  TypeScript docgen, and a read-only `--check` for CI
