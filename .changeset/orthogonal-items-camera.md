---
'systemviz': minor
---

`orthogonal` queues and stacks now keep their base box on the layer plane and stand their item boxes (stack frames, queue slots) at a right angle on top of it, in the perspective view. `capacity` is optional on queues and stacks: without it a stack grows with its frames and a queue is unbounded, drawing one slot per item (up to 12), and the node relayouts as it changes size. The three.js camera keeps the user's view: once they orbit, pan, zoom or pick, resizes, relayouts, live updates, theme and layer changes leave it alone, a focused node is followed only when it actually moves, each camera keeps its own view across `setCamera()` switches, and a drag cancels a running camera flight. Only `fit()` reframes.
