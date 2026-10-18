# @systemviz/layout-dagre

[dagre](https://github.com/dagrejs/dagre) (MIT) layout adapter for [systemviz](https://www.npmjs.com/package/systemviz).

```js
import { createRegistry, createSystemViz } from 'systemviz';
import { registerDagre } from '@systemviz/layout-dagre';

const registry = createRegistry();
registerDagre(registry, { ranker: 'network-simplex' });
const viz = createSystemViz(el, { registry, layout: { engine: 'dagre', direction: 'RIGHT', routing: 'orthogonal' } });
```

`@dagrejs/dagre` is a peer dependency. Parallel edges between the same pair of
nodes are collapsed before layout and share the resulting bend points.

License: Apache-2.0 (this adapter). dagre itself is MIT.
