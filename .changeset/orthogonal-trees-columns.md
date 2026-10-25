---
"systemviz": minor
---

Orthogonal items now stand in columns:
- **Queue:** the slots stack with the head at the bottom. `dequeue` takes the bottom item and the items above move down.
- **Stack:** `pop` takes the top frame off.
- **Tree:** trees accept `orthogonal` too, growing upward from the base and branching above each parent.

Upright nodes keep a fixed base flush on the layer and grow upward only. The top view and the SVG renderer draw their items flat, shrunk to fit that base.

Two new settings control height, on a node or as layout defaults:
- `uprightHeight`: the height items may reach before they shrink (default 0.7 × `layerGap`).
- `uprightMinScale`: the smallest item scale (default 0.4).

Past that floor the layout raises the layers above the column and lowers them again as it shrinks. Positioned layers report this as `shift`, and upright nodes report `rise` and `meta.scale`. In the three.js renderer, item boxes glide to their new places: new items grow in, and removed ones shrink away. The playground gains a `primitives.html` page showing all three, flat and upright.
