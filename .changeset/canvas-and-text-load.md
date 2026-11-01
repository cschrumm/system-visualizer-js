---
"systemviz": minor
---

Render into your own `<canvas>`, and load models from text.
- **Canvas containers:** `createSystemViz(canvas, { renderer: threeRenderer() })` draws into the given canvas. The canvas is passed to `createRenderer(canvas)`, keeps its styles and place in the page, and is not removed on `dispose()`. A canvas sized only by its attributes gets a pinned CSS size, so a pixel ratio above 1 doesn't make it grow on resize. Without a renderer, or with `svgRenderer()`, a canvas container throws an error that says what to pass.
- **`load()` accepts text:** `viz.load(text)` reads JSON when the text starts with `{` and DSL otherwise. `viz.load(text, { format: 'json' | 'dsl' })` forces one reader. The DSL parser is imported on demand and uses the viz's registry. `<system-viz>`'s `load()` follows the same rules.
- **Breaking for code that relied on the old error:** `load('…')` with DSL text used to throw; it now parses it.
- **Strict mode:** `{ strict: true }` on `validateModel()`, `parse()`, `validate()` and `viz.load()` rejects typos and dangling references that the open format otherwise lets through. It reports unknown properties (with a "did you mean" hint), `undefined` values, unregistered node and edge kinds, a model wrapped in an envelope such as `{ model: {...} }`, and layer references when no layers are declared. In DSL it also reports undeclared edge endpoints and unknown layers and parent groups, as a `DslError` with the line. Each kind's own properties (`deadLetter`, `partitions`) are accepted, and so are `description`, `data`, `meta` and keys starting with `x-` or `_`. `strictIssues()` returns only the strict issues.
