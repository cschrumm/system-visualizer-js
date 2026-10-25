---
"systemviz": minor
---

Picking is on by default. Clicking a node flies the camera to it, and Escape goes back.
- **New `flags` object:** `advanced.flags.picking` (DSL `advanced { flags picking=false }`) turns picking off. It defaults to `true`, is validated, and is published in the JSON Schema with `additionalProperties: false`.
- **Precedence:** `view.picking` still works as the older spelling. `advanced.flags` wins over it, and the `threeRenderer({ picking })` option wins over both.
- **Fix:** clicks no longer miss nodes that moved after a hover, such as during a relayout transition or after isolating a layer. three.js caches an instanced mesh's bounds on its first raycast, and moved instances now reset those bounds.
- **Columns pick their node:** clicking an upright queue, stack or tree column picks the node it stands on.
- **New method:** `renderer.pickAt(x, y)` returns the node under a canvas point.
