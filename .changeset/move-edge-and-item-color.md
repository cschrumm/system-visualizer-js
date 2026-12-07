---
"systemviz": minor
---

A `move` edge kind and per-node item colors.
- **`move` edges:** a new built-in edge kind that moves one item between two queues: the source dequeues when the particle leaves and the target enqueues when it lands, so a dead-letter queue sending its messages back (a redrive) is one traversal. Edge kind definitions take `ops: [{ op, at, target }]` for kinds that act on both ends; they run after the single `op`. Strict mode knows `move`.
- **`itemColor` style:** `style: { itemColor: '#e5484d' }` (DSL `style #orders.dlq item-color=#e5484d`) colors a node's items (queue slots, stack frames, tree nodes) instead of the theme's `item.fill`, in both the three.js and the SVG renderer. The three.js renderer shares one material per color and keeps the color while a removed item shrinks away.
