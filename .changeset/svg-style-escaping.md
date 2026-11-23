---
"systemviz": patch
---

Security: the SVG renderer and `renderToString()` now escape style values (`color`, `stroke`, `opacity`), theme colors and renderer options before writing them into markup. Before this, a model with a style value such as `red"/><image href="x" onerror="…"/>` could add elements and event handlers to the output, so rendering a model from an untrusted source could run script in the page. Labels and ids were already escaped. The three.js renderer was not affected.
