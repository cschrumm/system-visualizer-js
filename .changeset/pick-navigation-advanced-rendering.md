---
"systemviz": minor
---

Add pick navigation and configurable lighting. `view picking` (or `threeRenderer({ picking: true })`) lets the user click a node to fly the camera to it; Escape goes back through the pick list, and `viz.focus(id)` / `viz.unfocus()` do the same from code. The new `advanced { lights { ... } materials { ... } shadow ... }` DSL block (`model.advanced` in JSON) configures the three.js renderer's lights (a preconfigured `sun` plus ambient, directional, point, spot and hemisphere lights), named Phong / Physical / Normal materials applied with `material=<name>` on nodes and edges (the first is the default for nodes), and shadows. `resolveAdvanced()` and the default tables are exported from `systemviz`.
