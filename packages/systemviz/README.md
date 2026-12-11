# systemviz

**Framework-agnostic 3D / 2.5D system-flow visualization on three.js.**
Describe an architecture in JSON or a small text DSL, lay it out on stacked layer
planes with hierarchical and orthogonal routing, and animate the traffic flowing
through it: calls, replies, messages, queues, stacks, trees and long-running
services. Push events in from your application or pull them from an endpoint.

![The Blazor Server example: a simulated card-payments pipeline in 3D during a Black Friday surge. Four queues with autoscaling worker pools between them call external APIs and write to SQL Server; red dead letters stack up in a DLQ in front of each queue; a live HUD shows the stages, throughput, activity and ledger.](https://raw.githubusercontent.com/cschrumm/system-visualizer-js/main/docs/images/advanced-sample.jpg)

*The [Blazor Server example](https://github.com/cschrumm/system-visualizer-js/tree/main/examples/advancedsample): a simulated card-payments pipeline.*

- Zero runtime dependencies in the core; `three` is an optional peer dependency
  (only needed for the WebGL renderer). Apache-2.0.
- JSON model (with a published JSON Schema) and a DSL that compiles to it.
- Built-in layouts: layered (Sugiyama), tidy tree, grid, force, manual, plus
  micro-layouts for stacks, queues, topics and trees. Pluggable engines:
  `@systemviz/layout-dagre` (MIT) and `@systemviz/layout-elk` (optional, EPL-2.0 peer).
- Layers on z-planes with vertical risers ("Manhattan in 3D"), explode / collapse / isolate.
- Traffic engine: event mode (one particle per traversal), rate mode (density by
  throughput, Vizceral style) with automatic degradation, replay, node heat.
- Renderers: three.js (WebGL, instanced) and a standalone SVG renderer that also
  works headless in Node. Custom element `<system-viz>`.
- Input adapters: WebSocket, Server-Sent Events, polling, async iterables,
  functions; `@systemviz/adapter-otel` maps OpenTelemetry spans to traversals.
- Written in TypeScript, shipped as plain ES modules with `.d.ts` types, tree-shakeable, shipped
  unbundled for bundlers plus minified / unminified browser bundles.

Full reference: [docs/USAGE.md](https://github.com/cschrumm/system-visualizer-js/blob/main/docs/USAGE.md) covers the model, the DSL, layout,
traffic, structural events, primitives, sources, renderers, the custom element,
themes, extension points and the adapter packages.
[docs/detailed_dsl.md](https://github.com/cschrumm/system-visualizer-js/blob/main/docs/detailed_dsl.md) is the detailed DSL reference.

## Install

```sh
npm install systemviz three
# optional engines / adapters
npm install @systemviz/layout-dagre @dagrejs/dagre
npm install @systemviz/layout-elk elkjs      # EPL-2.0, see its README
npm install @systemviz/adapter-otel
```

## Quick start

```js
import { createSystemViz } from 'systemviz';
import { threeRenderer } from 'systemviz/three';
import { parse } from 'systemviz/dsl';

const source = `
layer edge z=0
layer services z=1
layer data z=2

client web "Web client" @edge
service api "Orders API" @services
queue orders capacity=500 @services
service worker long-running @services
database db @data

group checkout dir=right routing=orthogonal padding=16 {
  api -> orders : publish
  orders -> worker : consume
}
web -> api : call
worker -> db : write
style publish color=#f59e0b dashed
`;

const viz = createSystemViz(document.querySelector('#viz'), {
  renderer: threeRenderer({ camera: 'orthographic', controls: true }),
  layout: { engine: 'layered', routing: 'orthogonal', nodeGap: 40, layerGap: 160 },
});
await viz.load(parse(source));

viz.traffic.emit({ from: 'api', to: 'orders', kind: 'publish', payload: 'order-1' });
const stop = viz.connect({ type: 'sse', url: '/events' });
// later: stop(); viz.dispose();
```

Without a bundler, use the standalone bundle (three.js included) and the
`SystemViz` global:

```html
<script src="https://unpkg.com/systemviz/dist/systemviz.iife.min.js"></script>
<script>
  const viz = SystemViz.createSystemViz(document.querySelector('#viz'), { renderer: SystemViz.threeRenderer() });
  viz.load(SystemViz.parse('service a\nqueue b\na -> b : publish'));
</script>
```

Or the custom element:

```html
<script type="module">import 'systemviz/element/define';</script>
<system-viz renderer="three" stream="/events">
  service api
  queue jobs
  api -> jobs : publish
</system-viz>
```

## Entry points

| Import | Contents | Needs `three` |
|---|---|---|
| `systemviz` | model, graph, layouts, primitives, traffic engine, SVG renderer, adapters | no |
| `systemviz/three` | three.js renderer | yes |
| `systemviz/svg` | SVG renderer and `renderToString` (headless) | no |
| `systemviz/dsl` | `parse`, `stringify`, `tokenize` | no |
| `systemviz/element` | `SystemVizElement`, `defineElement` (no side effects) | optional |
| `systemviz/element/define` | registers `<system-viz>` (side effect) | optional |
| `systemviz/adapters` | sources: SSE, WebSocket, poll, iterable, function, timer | no |
| `systemviz/schema.json` | JSON Schema for the model | no |

Browser bundles in `dist/`: `systemviz.browser[.min].js` (ESM, `three` left as a
bare import for import maps) and `systemviz.iife[.min].js` (`SystemViz` global,
three.js bundled; see `THIRD_PARTY_LICENSES`).

## The model

JSON is the canonical format; the DSL compiles to it.

```json
{
  "version": 1,
  "layers": [{ "id": "edge", "z": 0 }, { "id": "services", "z": 1 }, { "id": "data", "z": 2 }],
  "nodes": [
    { "id": "api", "kind": "service", "layer": "services", "label": "Orders API" },
    { "id": "orders", "kind": "queue", "layer": "services", "capacity": 500 },
    { "id": "worker", "kind": "service", "layer": "services", "longRunning": true },
    { "id": "db", "kind": "database", "layer": "data" }
  ],
  "edges": [
    { "id": "e1", "from": "api", "to": "orders", "kind": "publish" },
    { "id": "e2", "from": "orders", "to": "worker", "kind": "consume" },
    { "id": "e3", "from": "worker", "to": "db", "kind": "call" }
  ],
  "groups": [
    { "id": "checkout", "children": ["api", "orders", "worker"],
      "layout": { "engine": "layered", "direction": "RIGHT", "routing": "orthogonal", "padding": 16 } }
  ],
  "styles": { "edge.publish": { "color": "#f59e0b", "dash": true } }
}
```

- Every element has a stable `id`. `kind` selects a registered node or edge kind.
- Groups nest (`parent` or `children`), can be `collapsed` (a `box`) and carry
  their own layout options. Elements inherit the layer of their group; a group
  without a layer takes the layer of its children.
- Unknown properties are kept and passed through to plugins.
- `validateModel(json)` checks the schema and references; `normalizeModel(json)`
  fills defaults. `validate(input)` from `systemviz/dsl` checks DSL text, JSON
  text or an object in one call and reports `line:column` or a model path.
- `advanced` accepts every three.js light and mesh material class with its
  scalar properties (colors, numbers, booleans, enums such as `side=double`),
  and effects: tone mapping, image-based environment light, fog, a lit ground
  with a grid, and bloom.
- With the `manual` engine, nodes and groups take pinned `x`/`y` centers; a
  group keeps its center as children come and go (a worker pool that scales).
- `orthogonal: true` on a queue, stack or tree stands its items upright on a
  fixed base box in the 3D perspective view. Stacks pop from the top, queues
  dequeue from the bottom, and trees grow upward. Tall columns shrink their items
  (`uprightHeight`, `uprightMinScale`), and past that the layers above move up.
  `capacity` is optional; without it the node sizes to its items.
- The three.js camera keeps the user's view through relayouts, live updates,
  resizes, layer changes and camera switches; only `fit()` reframes it.

Built-in node kinds: `service`, `database`, `cache`, `queue`, `topic` (`bus`),
`stack`, `tree`, `box`, `client`, `external`, `gateway`, `function`, `storage`.
Edge kinds: `call`, `reply`, `publish`, `consume`, `enqueue`, `dequeue`, `push`,
`pop`, `error`, `retry`, `read`, `write`, `stream`.

### DSL

```
layer <id> [z=<n>] ["label"]
<kind> <id> ["label"] [key=value ...] [flag ...] [@layer]
group|box <id> ["label"] [engine=.. dir=.. routing=.. padding=..] [collapsed] [@layer] { ... }
<a> -> <b> [-> <c>] [: <kind>] ["label"] [key=value ...]     # also <- and <->
<a>.<port> -> <b>                                             # ports: ports=[in, out]
style <kind | node.kind | edge.kind | #id> key=value ...
layout engine=layered dir=down routing=orthogonal nodeGap=40 rankGap=70 layerGap=160
```

Flags such as `long-running` become `longRunning: true`. Lists are written
`items=[a, b, "c d"]`. Comments start with `#` (followed by a space), `//` or
`/* */`. Edges written inside a `group { }` block pull their top-level endpoints
into the group. Undeclared endpoints are created as services (`strict: true` to
forbid). Register your own statements with `registry.registerDslKeyword()`.

## Layout

Options use one vocabulary; adapters translate it per engine:

| Option | Meaning | Default |
|---|---|---|
| `engine` | `layered`, `tree`, `grid`, `force`, `manual`, `dagre`, `elk`, or a custom id | `layered` |
| `direction` | `DOWN`, `RIGHT`, `UP`, `LEFT` | `DOWN` |
| `routing` | `orthogonal`, `straight`, `polyline` (or a custom router id) | `orthogonal` |
| `strategy` | `joint` (one layout of all layers, split by z, so nodes stay aligned across planes) or `independent` (each layer laid out on its own, centred) | `joint` |
| `nodeGap`, `rankGap`, `edgeGap`, `padding`, `layerGap`, `scale` | world units | 40, 70, 12, 24, 160, 1 |

The pipeline is: sizes (kind defaults or micro-layouts) → compound layout
bottom-up (children first, container sized with padding) → layers stacked on
z-planes → edge routing (channels between ranks, dummy positions for long
edges, risers between layers) → post-processors → scale. Everything is async
and abortable, so engines can run in workers.

A layout engine is `{ id, layout(graph, options, signal) }` returning center
coordinates, optional bend points and ranks. Register it with
`registry.registerLayout()`; routers with `registerRouter()`; post-processors
(bundling, nudging) with `registerPostProcessor()`.

## Traffic

```js
viz.traffic.emit({ from: 'api', to: 'orders', kind: 'publish', status: 'ok', duration: 120, size: 2048, payload: 'order-1', traceId: 't1' });
viz.traffic.emit([{ type: 'node.add', node: { id: 'cache', kind: 'cache' } }, { type: 'edge.add', edge: { from: 'api', to: 'cache', kind: 'read' } }]);
viz.traffic.setRate('api->orders', 25, { errorRatio: 0.05 }); // rate mode
viz.traffic.replay({ from: Date.now() - 60000, speed: 4 });   // replay; .pause() .play() .seek() .live()
```

- Color by kind or status, particle size by payload size, and speed by how
  long the operation takes: a traversal's `duration`, or `latency` declared on
  an edge, style or edge kind (`api -> db : read latency=25`). A log time
  scale keeps 2 ms, 25 ms and 1.5 s visibly different; `traffic.timeScale`
  switches to `linear` or `clamp`. Node color is decaying heat for request
  rate and error ratio (`hooks.colorizeNode` to override).
- Edge kinds carry primitive operations: `publish`/`enqueue` enqueue into the
  target queue on arrival, `consume`/`dequeue` dequeue on departure, `push`/`pop`
  drive stacks, `move` carries an item from one queue to another (a DLQ redrive),
  topics fan out to their subscribers, full queues overflow to a `deadLetter`
  node. The `itemColor` style colors a node's items (red dead letters, say).
- Event mode degrades to rate mode automatically above `autoThreshold` events
  per second and caps live particles at `maxParticles`.
- `setSpeed(n)`, `pause()` and `play()` work on live traffic too: slow motion
  and freeze-frame for particles, heat and rate mode alike.
- Hooks: `onBeforeLayout`, `onAfterLayout`, `onTraversal` (return `false` to
  drop), `onFrame`, `colorizeNode`.

`viz.connect(source)` accepts a URL (`ws://` → WebSocket, otherwise SSE), a
spec `{ type: 'poll', url, interval }`, an async iterable, a function or a
`Source` object, and returns a disconnect function. Messages are JSON: one
event, an array, or `{ events: [...] }`.

## Primitives and operations

```js
viz.op('frames', 'push', 'parse');   // stack: push, pop, peek, clear
viz.op('orders', 'enqueue', 'm1');   // queue: enqueue, dequeue, peek, clear (capacity, deadLetter)
viz.op('events', 'publish', 'e1');   // topic / bus: publish (fan-out)
viz.op('calls', 'insert', { id: 'x', label: 'x' }, 'root'); // tree: insert, remove, expand, collapse, toggle
viz.expand('checkout'); viz.collapse('checkout'); viz.toggle('checkout');   // box / group drill-down
```

Register a primitive with `registry.registerPrimitive({ kind, schema, layout, ops })`.

## Extension points

All registrations are additive and throw on collisions unless `{ override: true }`:
node and edge kinds, primitives, layout engines, routers, post-processors,
themes, input sources, DSL keywords and interaction plugins
(`registerPlugin({ id, install(viz) })`). Renderers are plain factories
`(ctx) => { setScene, frame, dispose, ... }`.

## Renderers

- **three.js** (`threeRenderer(options)`): orthographic top view or perspective
  with OrbitControls (`controls: true` loads the addon lazily), one
  InstancedMesh per node shape, merged line geometry, instanced particles,
  canvas-sprite labels (or your own `labels(node, theme)` for troika),
  `viz.layers.explode() / collapse() / isolate(id) / fade(id, opacity)`,
  picking (`select` / `hover` events), `+n` badges on full queues and stacks,
  and item updates redrawn at most once per frame. No custom shaders, so a
  WebGPURenderer can be injected through `createRenderer` (the environment
  and bloom effects then switch off).
- **SVG** (`svgRenderer(options)` / `renderToString(scene, { theme })`): a
  separate 2D renderer with `<title>` / `<desc>` accessibility metadata, CSS
  transitions and `layerMode: 'stack' | 'oblique' | 'flat'`. Works in Node.

## Packages

| Package | Contents | Runtime deps |
|---|---|---|
| `systemviz` | core + three / svg / dsl / element / adapters sub-paths | `three` (optional peer) |
| `@systemviz/layout-dagre` | dagre adapter | `@dagrejs/dagre` (peer, MIT) |
| `@systemviz/layout-elk` | ELK adapter with Web Worker bootstrap | `elkjs` (optional peer, EPL-2.0, never bundled) |
| `@systemviz/adapter-otel` | OpenTelemetry spans → traversals | none |

## Examples

- `examples/fastapi-site` — a Python FastAPI site that renders a 35-node order-processing
  platform (four layers, groups and a drill-down box, queues with a dead-letter queue, a topic,
  a stack, a tree, ports) and streams simulated traffic over SSE, WebSocket or polling, with
  server-driven phases (surge, scale-out, incident, maintenance), replay, an OpenTelemetry
  sample and SVG export. See [its README](https://github.com/cschrumm/system-visualizer-js/blob/main/examples/fastapi-site/README.md); run with
  `pnpm build` then `pnpm example`.
- `examples/advancedsample` — a .NET 11 Blazor Server site that plays a simulated card-payments
  platform in 3D: four queues with autoscaling worker pools between them, calls to external APIs,
  a ledger in SQL Server, a dead-letter queue in front of each queue, slow motion and pause, a live
  HUD, and a night look (tone mapping, fog, lit ground, bloom). See
  [its README](https://github.com/cschrumm/system-visualizer-js/blob/main/examples/advancedsample/README.md); run with `pnpm build` then `pnpm example:blazor`.
- `apps/playground` — the Vite playground used during development (`pnpm dev`).

## Development

```sh
corepack pnpm install
pnpm test          # vitest
pnpm build         # tsdown + tsc declarations
pnpm check         # lint, test, build, typecheck, publint, attw, license gate, size budgets
pnpm test:py       # pytest suite of the FastAPI example (pip install -r examples/fastapi-site/requirements-dev.txt)
pnpm test:dotnet   # xUnit suite of the Blazor example (.NET 11 SDK)
pnpm dev           # playground (Vite)
```

Tests live in two places: `packages/<name>/test` for package internals and the root `test/`
folder for the public entry points (`systemviz`, `systemviz/dsl`, `systemviz/three`, ...),
both run by `pnpm test` against the source through vitest aliases (no build needed).

Releases use Changesets and npm trusted publishing (OIDC) from GitHub Actions;
the first publish of each package has to be done manually once before a trusted
publisher can be attached.

## License

Apache-2.0. See `LICENSE`, `NOTICE` and, for the standalone browser bundle,
`THIRD_PARTY_LICENSES` (three.js, MIT). The traffic-animation ideas follow
Netflix Vizceral (Apache-2.0) and 3d-force-graph (MIT); no code was copied.
