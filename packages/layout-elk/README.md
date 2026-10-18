# @systemviz/layout-elk

[Eclipse Layout Kernel](https://eclipse.dev/elk/) adapter for [systemviz](https://www.npmjs.com/package/systemviz):
high-quality layered layout, orthogonal edge routing and ports.

```js
import { createRegistry, createSystemViz } from 'systemviz';
import { registerElk } from '@systemviz/layout-elk';

const registry = createRegistry();
registerElk(registry, {
  // run ELK in a real Web Worker (recommended in browsers)
  workerUrl: new URL('elkjs/lib/elk-worker.min.js', import.meta.url),
});
const viz = createSystemViz(el, { registry, layout: { engine: 'elk', routing: 'elk' } });
```

`elkjs` is loaded lazily and only when the engine runs; it is an **optional
peer dependency** and is never bundled into systemviz or this adapter.

## License notice

This adapter is Apache-2.0. **elkjs is distributed under the Eclipse Public
License 2.0** (dual licensed EPL-2.0 or GPL-3.0-or-later; we use it under
EPL-2.0). If you install elkjs you receive it under its own license. The ELK
project's `libavoid` module (LGPL) is not used.
