# systemviz usage guide

This guide describes everything the `systemviz` package and its adapter
packages can do and how to use it. The [README](../README.md) is the short
version; this document is the reference.

Contents

1. [Concepts](#1-concepts)
2. [Installation](#2-installation)
3. [Getting started](#3-getting-started)
4. [The model](#4-the-model)
5. [The DSL](#5-the-dsl)
6. [The `SystemViz` object](#6-the-systemviz-object)
7. [Layout](#7-layout)
8. [Traffic](#8-traffic)
9. [Structural events and the graph API](#9-structural-events-and-the-graph-api)
10. [Primitives and operations](#10-primitives-and-operations)
11. [Connecting live data](#11-connecting-live-data)
12. [Renderers](#12-renderers)
13. [The `<system-viz>` element](#13-the-system-viz-element)
14. [Themes](#14-themes)
15. [Extending systemviz](#15-extending-systemviz)
16. [Adapter packages](#16-adapter-packages)
17. [Headless use and testing](#17-headless-use-and-testing)
18. [Bundles and entry points](#18-bundles-and-entry-points)
19. [The FastAPI example](#19-the-fastapi-example)
20. [The Blazor Server example](#20-the-blazor-server-example)
21. [Troubleshooting](#21-troubleshooting)

---

## 1. Concepts

systemviz draws a software system as boxes on stacked planes and animates the
traffic flowing through it. Four independent stages do the work:

| Stage | Input | Output | Where |
|---|---|---|---|
| **Model** | JSON (or DSL text compiled to JSON) | a normalized, validated `SystemGraph` | `systemviz`, `systemviz/dsl` |
| **Layout** | the graph plus layout options | a `PositionedScene`: nodes with `x, y, z` centers and sizes, groups, edge polylines, layer planes | `systemviz` |
| **Traffic** | traversal and structural events | particles, node heat, primitive operations, replay | `systemviz` |
| **Render** | the scene and the per-frame traffic state | WebGL (three.js) or SVG, in the browser or as a string in Node | `systemviz/three`, `systemviz/svg` |

Vocabulary used throughout:

- **Node**: a service, database, queue, client and so on. Every node has a
  `kind` that decides its shape, size, color and behaviour.
- **Edge**: a directed connection between two nodes with a `kind` such as
  `call`, `publish` or `consume`. Edge kinds decide the particle look and which
  primitive operation fires when a particle leaves or arrives.
- **Group**: a container of nodes (and other groups) with its own layout
  options. A **box** is a group that is drawn collapsed as a single node and can
  be expanded for a drill-down.
- **Layer**: a horizontal plane at elevation `z`. Edges that cross layers get a
  vertical **riser**.
- **Primitive**: a node kind with inner structure and runtime operations:
  stack, queue, topic, tree and box.
- **Traversal**: one message or request moving along an edge. Traversals are
  what you push in from your application or receive from a stream.
- **Structural event**: a change to the model (add a node, remove an edge,
  expand a box) pushed over the same channel as traversals.

---

## 2. Installation

```sh
npm install systemviz three            # three is only needed for the WebGL renderer
npm install @systemviz/layout-dagre @dagrejs/dagre   # optional: dagre engine (MIT)
npm install @systemviz/layout-elk elkjs              # optional: ELK engine (elkjs is EPL-2.0, never bundled)
npm install @systemviz/adapter-otel                  # optional: OpenTelemetry spans to traversals
```

Requirements:

- `three` from `0.170` up to (not including) `0.190`, as an optional peer dependency.
- Any modern browser with ES2022 modules. The SVG renderer and the whole
  pipeline except `systemviz/three` also run in Node 22 or later.

Without a bundler use the standalone bundle, which contains three.js and exposes
the `SystemViz` global:

```html
<script src="https://unpkg.com/systemviz/dist/systemviz.iife.min.js"></script>
```

or the ESM browser bundle with an import map that resolves `three`:

```html
<script type="importmap">
  { "imports": { "three": "https://unpkg.com/three@0.186.1/build/three.module.js",
                 "three/addons/": "https://unpkg.com/three@0.186.1/examples/jsm/" } }
</script>
<script type="module">
  import { createSystemViz, threeRenderer, parse } from 'https://unpkg.com/systemviz/dist/systemviz.browser.min.js';
</script>
```

---

## 3. Getting started

### 3.1 With a bundler

```js
import { createSystemViz } from 'systemviz';
import { threeRenderer } from 'systemviz/three';
import { parse } from 'systemviz/dsl';

const viz = createSystemViz(document.querySelector('#viz'), {
  renderer: threeRenderer({ camera: 'orthographic', controls: true }),
  theme: 'dark',
  layout: { engine: 'layered', direction: 'RIGHT', routing: 'orthogonal' },
});

await viz.load(parse(`
  layer services z=1
  layer data z=0
  client web "Web client" @services
  service api "Orders API" @services
  queue orders capacity=8 @services
  service worker long-running @services
  database db @data
  web -> api
  api -> orders : publish
  orders -> worker : consume
  worker -> db : write
`));

viz.traffic.emit({ from: 'web', to: 'api', kind: 'call', duration: 120 });
const disconnect = viz.connect('/events');        // Server-Sent Events
// ... later
disconnect();
viz.dispose();
```

`load()` accepts a JSON model object, a normalized model, a `SystemGraph`, or
text. Text whose first non-blank character is `{` is read as JSON; anything else
is read as DSL, with the viz's registry so custom keywords work. The DSL parser is
imported on demand, so apps that never load DSL text don't download it. Pass
`{ format: 'json' }` or `{ format: 'dsl' }` to force one reader:

```js
await viz.load(await (await fetch('/scene.json')).text());   // JSON text
await viz.load('service api\nqueue jobs\napi -> jobs : publish');  // DSL text
await viz.load(source, { format: 'dsl' });
```

Malformed JSON rejects with a `SyntaxError` ("invalid JSON model: ..."), and DSL
errors reject with a `DslError` that carries the line and column.

### 3.2 Without a bundler

```html
<div id="viz" style="height: 480px"></div>
<script src="https://unpkg.com/systemviz/dist/systemviz.iife.min.js"></script>
<script>
  const viz = SystemViz.createSystemViz(document.getElementById('viz'), {
    renderer: SystemViz.threeRenderer({ camera: 'perspective', controls: true }),
  });
  viz.load(SystemViz.parse('service api\nqueue jobs\napi -> jobs : publish'));
</script>
```

Everything exported by `systemviz`, `systemviz/three`, `systemviz/dsl`,
`systemviz/svg`, `systemviz/adapters` and `systemviz/element` is available on
the `SystemViz` global.

### 3.3 As a custom element

```html
<script type="module">import 'systemviz/element/define';</script>

<system-viz renderer="three" camera="perspective" theme="dark" stream="/events" fit>
  service api
  queue jobs
  api -> jobs : publish
</system-viz>
```

See [section 13](#13-the-system-viz-element) for the attributes and events.

---

## 4. The model

JSON is the canonical format. The DSL compiles to it, `viz.load()` consumes it,
and `systemviz/schema.json` is a JSON Schema (draft 2020-12) for it.

```json
{
  "version": 1,
  "layers": [{ "id": "services", "z": 1 }, { "id": "data", "z": 0 }],
  "nodes": [
    { "id": "api", "kind": "service", "label": "Orders API", "layer": "services" },
    { "id": "orders", "kind": "queue", "capacity": 8, "deadLetter": "orders-dlq", "layer": "services" },
    { "id": "orders-dlq", "kind": "queue", "capacity": 4, "layer": "services" },
    { "id": "db", "kind": "database", "layer": "data" }
  ],
  "edges": [
    { "from": "api", "to": "orders", "kind": "publish" },
    { "from": "orders", "to": "orders-dlq", "kind": "enqueue" },
    { "from": "api", "to": "db", "kind": "write" }
  ],
  "groups": [
    { "id": "checkout", "label": "Checkout", "children": ["api", "orders"],
      "layout": { "direction": "RIGHT", "padding": 16 } }
  ],
  "styles": { "edge.publish": { "color": "#f59e0b", "dash": true } },
  "layout": { "engine": "layered", "direction": "DOWN", "routing": "orthogonal" },
  "advanced": {
    "flags": { "picking": true },
    "lights": [{ "name": "sun", "intensity": 2 }],
    "materials": [{ "type": "PhongMaterial", "name": "matte", "shininess": 10 }],
    "shadow": { "enabled": true }
  }
}
```

`advanced` sets the lights, materials and shadows of the three.js renderer and
its viewer `flags` ([section 4.8](#48-lights-materials-shadow-and-effects)).
`flags.picking` (on by default) lets a click fly the camera to a node
([section 12.1](#121-threejs-renderer)). `view.picking` is its older spelling.

Only `nodes` is required. Unknown properties on any element are kept and passed
through to layouts, renderers and plugins.

### 4.1 Layers

| Field | Type | Meaning |
|---|---|---|
| `id` | string | referenced by nodes and groups (`layer`) |
| `z` | number | elevation ordinal; higher `z` is drawn higher. The world elevation is `z × layerGap` |
| `label` | string | optional caption on the plane |

If a node has no `layer`, it takes the layer of its group. A group without a
layer takes the layer used by the majority of its children. When the model
has no layers at all, one implicit layer is created.

### 4.2 Nodes

| Field | Type | Meaning |
|---|---|---|
| `id` | string | required, unique across nodes and groups |
| `kind` | string | a registered kind (defaults to `service`, or the `defaultKind` option) |
| `label` | string | caption; defaults to the id |
| `layer` | string | layer id |
| `parent` | string | group id (alternative to listing the node in the group's `children`) |
| `width`, `height`, `depth` | number | override the kind's size (world units) |
| `x`, `y`, `pinned` | number, boolean | fixed center for the `manual` engine; with `pinned`, the `force` engine keeps it there too |
| `longRunning` | boolean | draws the node as a long-running process (pulse ring) |
| `orthogonal` | boolean | queues, stacks and trees: in the 3D perspective view the items stand upright on a fixed base box ([section 10.1](#101-orthogonal-queues-stacks-and-trees)) |
| `uprightHeight`, `uprightMinScale` | number | `orthogonal` items: the height they may reach before they shrink, and the smallest scale (0–1) before the layers above move up |
| `material` | string | name of a material in `advanced.materials` ([section 4.8](#48-lights-materials-shadow-and-effects)) |
| `ports` | array | see [ports](#44-ports) |
| `style` | object | per-node style, see [styles](#47-styles) |
| `capacity`, `items`, `deadLetter`, `partitions`, `collapsed` | | primitive fields, see [section 10](#10-primitives-and-operations) |

Built-in node kinds:

| Kind | Shape | Notes |
|---|---|---|
| `service` | rounded box | default kind |
| `database` | cylinder | |
| `cache` | cylinder (smaller) | |
| `client` | capsule | browsers, apps |
| `external` | hexagon | third-party systems |
| `gateway` | hexagon | |
| `function` | small rounded box | serverless functions |
| `storage` | box | object storage |
| `queue` | bar with slots | primitive: `items`, `capacity`, `deadLetter` |
| `topic` (alias `bus`) | long bar | primitive: `partitions`; fans out to subscribers |
| `stack` | frame stack | primitive: `items`, `capacity` (optional, fixed frame slots) |
| `tree` | rounded box with a tidy tree inside | primitive: `items` (nested or path strings), `collapsed` |
| `box` | box | a collapsed group drawn as a node |
| `generic` | box | fallback for unknown kinds in loose mode |

### 4.3 Edges

| Field | Type | Meaning |
|---|---|---|
| `id` | string | optional; generated as `from->to` (made unique when needed) |
| `from`, `to` | string | node or group ids. An edge may be written as `node.port` in the DSL; in JSON use `fromPort` / `toPort` |
| `kind` | string | a registered edge kind, default `call` |
| `label` | string | drawn near the middle of the edge |
| `fromPort`, `toPort` | string | port ids on the endpoints |
| `bidirectional` | boolean | double-headed; traversals in either direction travel the right way |
| `weight` | number | hint for layout engines (heavier edges are straighter) |
| `latency` | number or `[min, max]` | how long the operation takes, in ms; sets how fast particles cross the edge ([section 8.7](#87-time-and-latency)) |
| `material` | string | name of a material in `advanced.materials`; the edge is drawn as a lit tube instead of a line |
| `style` | object | per-edge style |

Built-in edge kinds and the primitive operation they trigger:

| Kind | Look | Operation |
|---|---|---|
| `call` | solid, arrow | none |
| `reply` | dashed, faster particles | none (travels back along the call edge when no reply edge exists) |
| `publish` | solid | `enqueue` on the **target** when the particle **arrives** |
| `enqueue` | solid | same as `publish` |
| `consume` | solid | `dequeue` on the **source** when the particle **spawns** |
| `dequeue` | solid | same as `consume` |
| `push` | solid | `push` on the target when the particle arrives |
| `pop` | solid | `pop` on the source when the particle spawns |
| `move` | dashed | `dequeue` on the **source** when the particle **spawns**, then `enqueue` on the **target** when it **arrives**: one item moves between two queues (a dead-letter queue sending its messages back, for example) |
| `error` | dashed | none; particles use the error color |
| `retry` | dashed, slower | none |
| `read`, `write` | solid | none |
| `stream` | solid, fastest | none |

Self-loops (`from === to`) are routed as a small loop next to the node, which
is how a retry on the same service is drawn.

### 4.4 Ports

Ports fix where an edge attaches to a node.

```json
{ "id": "gw", "kind": "gateway",
  "ports": [{ "id": "public", "side": "left", "position": 0.3 }, "admin/left/0.7", "metrics"] }
```

A port is an object `{ id, side, position }` or a shorthand string `id`,
`id/side` or `id/side/position`. `side` is `top`, `bottom`, `left` or `right`;
`position` runs from 0 to 1 along that side. Edges reference ports with
`fromPort` / `toPort` or, in the DSL, `gw.public -> api`.

### 4.5 Groups and boxes

| Field | Type | Meaning |
|---|---|---|
| `id` | string | required |
| `kind` | `group` or `box` | `box` is a group that starts collapsed |
| `label` | string | header text |
| `children` | string[] | node and group ids (nodes may instead name the group as their `parent`) |
| `parent` | string | nesting is unlimited |
| `collapsed` | boolean | when collapsed the group is a single node of kind `box`; edges to hidden children are lifted to the box |
| `layout` | object | the same options as the top-level `layout`, applied inside this group (engine, direction, routing, gaps, padding) |
| `layer` | string | layer id (children inherit it) |
| `style` | object | fill, stroke, opacity |
| `x`, `y`, `pinned` | number, boolean | fixed center for the `manual` engine, like a node's; with `pinned`, the `force` engine keeps it there too |
| `width`, `height` | number | size of the box drawn while the group is collapsed, or has no children |

A group placed with `x`/`y` keeps its center while its children come and go:
its size still comes from its children, laid out with the group's own
`layout`, so it grows and shrinks around that point and nothing else moves.
That is how a pool of autoscaling workers keeps its place:

```json
{ "id": "pool-fx", "label": "FX converters", "x": 1080, "y": 260, "children": [],
  "layout": { "engine": "grid", "columns": 1 } }
```

Children inherit the parent's engine, so inside a `manual` scene give the group
an engine of its own (above, one grid column); children without coordinates
would otherwise fall back to a grid. Coordinates of a nested group are
relative to its parent's content area.

Expand or collapse at runtime with `viz.expand(id)`, `viz.collapse(id)`,
`viz.toggle(id)` or the structural events `group.expand`, `group.collapse`,
`group.toggle`. Traffic addressed to a hidden child is drawn to and from the
box, and arriving particles heat the box.

### 4.6 Layout options in the model

The `layout` object and each group's `layout` take the options listed in
[section 7](#7-layout). Options passed to `createSystemViz({ layout })` or
`viz.relayout(options)` take precedence over the model's own.

### 4.7 Styles

`styles` maps a selector to properties. Selectors, from least to most specific:

| Selector | Matches |
|---|---|
| `service`, `queue`, ... | every node of that kind |
| `node.<kind>` | same, explicit |
| `call`, `publish`, ... | every edge of that kind |
| `edge.<kind>` | same, explicit |
| `group`, `group.box` | groups, or only collapsed boxes |
| `#id` | one element |

A `style` object on the element itself overrides all selectors. Properties:

| Property | Applies to | Meaning |
|---|---|---|
| `color` | nodes, edges, groups | base color; nodes blend heat on top of it |
| `shape` | nodes | one of `box`, `rounded`, `cylinder`, `bar`, `sphere`, `plane`, `hexagon`, `capsule`, `frame` |
| `opacity` | nodes, groups | 0 to 1 |
| `dash` (or `dashed`) | edges | dashed line |
| `width` | edges | line width |
| `speed` | edges | particle speed multiplier, applied after latency |
| `latency` | edges | how long the operation takes, in ms or `[min, max]`; the edge's own `latency` field wins |
| `particleColor`, `particleSize` | edges | particle overrides |
| `itemColor` | nodes | fill of the node's items (queue slots, stack frames, tree nodes) instead of the theme's `item.fill`; red dead letters in a dead-letter queue, for example |
| `fill`, `stroke` | groups | box and header colors |
| `material` | nodes, edges | named material, as the element's own `material` field |

Colors are CSS hex strings (`#f59e0b`) or named colors.

### 4.8 Lights, materials, shadow and effects

`advanced` controls how the three.js renderer lights and shades the scene, and
holds its viewer switches. All of its parts are optional: lights, materials,
shadow, five effects (below) and flags. The model keeps only what you wrote;
`resolveAdvanced(model.advanced)` (exported from `systemviz`) returns it with
the defaults below filled in. Without `advanced` the scene looks exactly as it
does by default: an ambient light, the `sun`, Lambert-shaded nodes, no shadows,
and picking on.
The SVG renderer ignores `advanced` and `material`.

```json
"advanced": {
  "lights": [
    { "name": "sun", "intensity": 2, "x": -300 },
    { "type": "PointLight", "name": "lamp", "at": "api", "z": 120, "color": "#ffd27f", "intensity": 2 },
    { "name": "ambient", "enabled": false }
  ],
  "materials": [
    { "type": "PhongMaterial", "name": "matte", "shininess": 10 },
    { "type": "PhysicalMaterial", "name": "glass", "roughness": 0.1, "transmission": 0.8, "opacity": 0.9 }
  ],
  "shadow": { "enabled": true, "mapSize": 2048 },
  "flags": { "picking": true }
}
```

The four parts in short:

- **Lights**: a list of `{ type, name, ...settings }`. Every scene starts with
  `ambient` and the directional `sun`. An entry with one of those names changes
  that light, a new name adds one, and `enabled: false` removes one. Positions
  are offsets from an anchor (the node or group named by `at`, else the scene
  center): `x` and `y` in the layout plane, `z` upward. Every three.js light
  type is available: `AmbientLight`, `DirectionalLight`, `PointLight`,
  `SpotLight`, `HemisphereLight`, `RectAreaLight` and `LightProbe`.
- **Materials**: a list of `{ type, name, ...settings }`. The **first** one is
  the default for every node; others are applied with `material=<name>` on a
  node, an edge or a style. A material's `color` multiplies the kind and heat
  colors, so leave it white unless you want a tint. Every three.js mesh
  material can be used (`BasicMaterial` ... `PhysicalMaterial`, `ToonMaterial`,
  `NormalMaterial` and the rest), by short name, class name
  (`MeshStandardMaterial`) or lower-case short form (`standard`). Edges with a
  material are drawn as tubes in a copy of it tinted with the edge color.
- **Shadow**: off unless `enabled` is true (`threeRenderer({ shadows })`
  overrides it). Only lights with `castShadow` cast shadows, which by default
  is just the `sun`. Nodes and tubes cast and receive them; `receivers` picks
  where else they land (`layers`, `ground` or `none`).
- **Flags**: on/off switches for the viewer. The only one is `picking`
  (default `true`): a click flies the camera to the node and Escape goes back.
  Set `"flags": { "picking": false }` (DSL `flags picking=false`) to make clicks
  only select. Unknown flags and non-boolean values fail validation.

**Effects** follow the `shadow` convention: each is off until its section sets
`enabled: true` (in the DSL, writing the statement turns it on).

```json
"advanced": {
  "toneMapping": { "enabled": true, "type": "agx", "exposure": 1.05 },
  "environment": { "enabled": true, "preset": "room", "intensity": 0.5 },
  "fog": { "enabled": true, "color": "#070b14" },
  "ground": { "enabled": true, "color": "#0b0f17", "grid": true, "gridColor": "#1b2536" },
  "bloom": { "enabled": true, "strength": 0.8, "radius": 0.45, "threshold": 1 }
}
```

| Section | Settings (defaults) | What it does |
|---|---|---|
| `toneMapping` | `type` (`neutral`: also `none`, `linear`, `reinhard`, `cineon`, `aces`, `agx`), `exposure` (1) | maps lit, possibly brighter-than-white colors to the screen; pairs with bright lights and bloom |
| `environment` | `preset` (`room`), `intensity` (1) | image-based light and reflections from three.js' RoomEnvironment, so metal and glass look like metal and glass. Lights Standard and Physical materials (Lambert and Phong too from three.js r183) |
| `fog` | `color` (theme background), `near`, `far` (following the camera), or `density` for exponential fog | fades the far side of the scene and the ground's edge into the background; perspective camera only |
| `ground` | `color` (theme layer fill), `roughness` (0.9), `metalness` (0), `opacity` (1), `offset` (2), `margin` (1.5 × the scene's extent, so fog hides the edges), `grid` (true), `gridColor` (theme layer stroke), `gridOpacity` (0.5), `gridCell` (sized to the scene) | a lit plane under the lowest layer that receives shadows (it replaces the invisible shadow catcher there), with an optional grid |
| `bloom` | `strength` (0.8), `radius` (0.4), `threshold` (1), `particleIntensity` (5) | glow around pixels brighter than `threshold` (linear, before tone mapping). Particles are drawn `particleIntensity` times brighter than their color so they glow; emissive materials glow once `emissiveIntensity` lifts them over the threshold |

`environment` and `bloom` load their three.js add-ons
(`three/addons/environments/RoomEnvironment.js` and the post-processing
passes) the first time a model turns them on; with an import map, map
`three/addons/` as well. Both need a `WebGLRenderer`: with a custom
`createRenderer` (WebGPU, say) they are skipped with a one-time warning.
`viz.renderer.effectsReady` resolves once the loads started by the current model
are done. With bloom on, the renderer draws through an EffectComposer whose
output pass applies the tone mapping.

Every **scalar** property of the three.js class can be set: colors, numbers,
booleans and enums by name or constant. Texture properties and line, points,
sprite and shader materials are not supported, and `validateModel()` reports
them ([section 4.9](#49-validation-and-normalization)). The property lists are
exported as `MATERIAL_PROPERTIES`, `LIGHT_PROPERTIES` and `ENUM_VALUES`.

The full reference, with every type's defaults and settings, the enum names
and the shadow settings, is in the DSL guide:
[lights](detailed_dsl.md#42-lights), [materials](detailed_dsl.md#43-materials),
[settings and enums](detailed_dsl.md#44-settings-values-and-enums),
[shadows](detailed_dsl.md#45-shadows),
[what is not supported](detailed_dsl.md#46-what-is-not-supported),
[flags](detailed_dsl.md#47-flags) and the effects:
[tone mapping](detailed_dsl.md#48-tone-mapping),
[environment](detailed_dsl.md#49-environment), [fog](detailed_dsl.md#410-fog),
[ground](detailed_dsl.md#411-ground) and [bloom](detailed_dsl.md#412-bloom).

### 4.9 Validation and normalization

```js
import { validateModel, normalizeModel, ModelError, schema } from 'systemviz';

const { valid, errors } = validateModel(json);   // errors: [{ path, message }]
const model = normalizeModel(json, { strict: true, defaultKind: 'service' });
```

- `validateModel` checks the JSON Schema and all references: edge endpoints,
  parents, children, layers, ports, `deadLetter` targets, duplicate ids,
  self-containing groups, `material` references, and in `advanced` the light
  and material types, names and every setting against the three.js class
  ([section 4.8](#48-lights-materials-shadow-and-effects)).
- `validate(input)` from `systemviz/dsl` checks DSL text, JSON text or a model
  object in one call, for example a file a user uploads:

  ```js
  import { validate } from 'systemviz/dsl';

  const { valid, errors, model, format } = validate(await file.text());
  // format: 'dsl' | 'json' | 'object'
  // DSL syntax error: [{ path: '', message, line, column }]
  // model errors:     [{ path: 'advanced.materials[0].map', message }]
  if (valid) viz.load(model);
  ```

  Text starting with `{` is read as JSON; invalid JSON reports the line and
  column where possible. Other text is parsed as DSL first and then checked
  with `validateModel`.
- `normalizeModel` fills defaults (ids for edges, `version`, `kind`, a
  `default` layer when none is declared, port shorthand). With `strict` (the
  default) it throws a `ModelError` carrying `issues` when validation fails;
  with `strict: false` the model is loaded best-effort. Unknown kinds are drawn
  with the `generic` shape.
- `schema` is the schema object; `systemviz/schema.json` is the same file for
  editors and other languages (the FastAPI example validates its scene with it
  in Python). A copy is kept in the repository at
  [`docs/schema/systemviz.schema.json`](schema/systemviz.schema.json)
  (regenerate it with `pnpm schema`). For each light and material type it
  lists exactly the settings that type accepts. See
  [detailed_dsl.md section 8](detailed_dsl.md#8-the-json-schema).

### 4.10 Strict mode

The model format is open: extra properties are allowed (custom data rides
along), unknown kinds are drawn as `generic`, a layer reference is ignored when
no layers are declared, and the DSL auto-declares edge endpoints it hasn't seen.
That makes typos silent. A misspelled property (`lable`), a kind (`servce`), a
wrapped JSON payload (`{ "model": { ... } }`) or a mistyped endpoint all load
without an error. Strict mode turns each of these into an error:

```js
validateModel(json, { strict: true, registry });   // reports every issue
parse(text, { strict: true, registry });           // throws a DslError at the first one
validate(input, { strict: true });                 // DSL, JSON text or object
await viz.load(input, { strict: true });           // ModelError (or DslError); nothing is loaded
```

| Check | Example message |
|---|---|
| unknown property, with a suggestion | `nodes[0].lable: unknown property "lable" (did you mean "label"?)` |
| model wrapped in an envelope | `model: unknown property "model" (it holds a model: load its "model" property instead)` |
| `undefined` value | `nodes[0].label: label is undefined` |
| unregistered node kind | `unknown node kind "servce" (did you mean "service"?)` |
| unregistered edge kind (kinds named in `styles` count) | `unknown edge kind "pubish" (did you mean "publish"?)` |
| group kind other than `group` / `box` | `unknown group kind "cluster" (expected "group" or "box")` |
| layer reference with no layers declared | `unknown layer "svc" (no layers are declared)` |
| DSL: undeclared edge endpoint | `Undeclared element "dbb" (line 2, column 1)` |
| DSL: unknown layer or parent group | `node "a": unknown layer "servics" (did you mean "services"?) (line 2, column 9)` |

Everything the regular validator checks (edge endpoints, duplicate ids,
materials, ...) is reported too. The known properties are those of the
[schema](schema/systemviz.schema.json), plus the properties a kind declares in
its `schema` (`deadLetter` on queues, `partitions` on topics and buses; see
`registerKind`). `description`, `data`, `meta`, and keys starting with `x-` or `_`
are always accepted, so put custom data there. Pass the `registry` you render
with so custom kinds count; `viz.load()` uses the viz's registry.
`strictIssues(model, { registry })` returns only the strict issues.

`normalizeModel`'s own `strict` option (on by default) is a different switch:
it only decides whether a model that fails the regular validation throws.

---

## 5. The DSL

The DSL is a line-oriented text form of the model. One statement per line,
`{ }` blocks for groups, and the usual comments. [detailed_dsl.md](detailed_dsl.md)
is the full reference for the language and its advanced features (lights,
materials, shadows, flags, orthogonal queues, stacks and trees, validation), with worked
examples.

```
# Comment, also // and /* ... */
layer edge z=2 "Edge"
layer services z=1
layer data z=0
layout engine=layered dir=right routing=orthogonal nodeGap=40 layerGap=160
advanced {
  flags picking
  lights { sun intensity=1.8 }
  materials {
    PhongMaterial matte shininess=20
    PhysicalMaterial glass roughness=0.1 transmission=0.6
  }
  shadow map-size=2048
}

client web "Web client" @edge
gateway gw ports=[public/left/0.3, admin/left/0.7] @edge
service api "Orders API" @services
queue orders capacity=8 dead-letter=orders-dlq @services
queue orders-dlq capacity=4 @services
topic events "order.events" partitions=3 @services
stack frames capacity=5 @services
tree config items=[app, app/db, app/db/pool, features/beta] @services
service worker long-running @services
database db "Postgres" material=glass @data

box fulfillment "Fulfillment" dir=right @services {
  worker -> frames : push
  frames -> worker : pop
  worker -> db : write
}

web -> gw
gw.public -> api
api -> orders : publish "new order"
orders -> worker : consume
orders -> orders-dlq : enqueue
worker -> events : publish
api <-> db : read
api -> api : retry

style publish color=#f59e0b dashed
style edge.retry color=#eab308 dashed
style #db color=#2563eb
style group.box fill=#1e293b
```

### 5.1 Statements

| Statement | Form |
|---|---|
| layer | `layer <id> [z=<n>] ["label"] [key=value ...]` |
| node | `<kind> <id> ["label"] [key=value ...] [flag ...] [@layer]`. `node <id>` uses the default kind |
| group / box | `group|box <id> ["label"] [engine=.. dir=.. routing=.. padding=..] [collapsed] [@layer] { ... }` |
| edge | `<a> -> <b> [-> <c> ...] [: <kind>] ["label"] [key=value ...]`, also `<-` and `<->` |
| style | `style <selector> key=value ...` with the selectors of [section 4.7](#47-styles) |
| layout | `layout engine=.. dir=.. routing=.. strategy=.. nodeGap=.. rankGap=.. edgeGap=.. padding=.. layerGap=.. scale=..` |
| view | `view [picking]` sets `model.view`. `view picking=false` is the older spelling of `advanced { flags picking=false }`; picking is on by default |
| advanced | `advanced { lights { ... } materials { ... } shadow [key=value ...] }` sets `model.advanced`, see below |

The `advanced` block takes three statements, one per line (or separated by `;`):

- `lights { ... }`: each line is `<Type> <name> [key=value ...]` to add a light, or
  `<name> [key=value ...]` to change one declared earlier or a preconfigured
  one (`sun`, `ambient`). Types: `AmbientLight`, `DirectionalLight`,
  `PointLight`, `SpotLight`, `HemisphereLight`, `RectAreaLight`, `LightProbe`,
  or the short forms `ambient`, `directional`, `point`, `spot`, `hemisphere`,
  `rectarea`. `enabled=false` removes a light.
- `materials { ... }`: the same forms with any material type of
  [section 4.8](#48-lights-materials-shadow-and-effects), written as the short name
  (`StandardMaterial`), the three.js class (`MeshStandardMaterial`) or the
  lower-case form (`standard`, `toon`, `basic`, ...). The first is the default.
  Enum settings take names: `side=double`, `blending=additive`.
- `shadow [key=value ...]`: turns shadows on and sets the shadow settings.

```
advanced {
  lights {
    sun intensity=2 x=-300 cast-shadow
    PointLight lamp at=api z=120 color=#ffd27f intensity=2
    SpotLight beam at=db z=400 angle=25 penumbra=0.3
    AmbientLight ambient enabled=false
  }
  materials { phong matte shininess=10; physical glass transmission=0.8 opacity=0.9 }
  shadow type=vsm map-size=1024 receivers=ground
}
service api material=glass
api -> db material=matte
```

Keys are camelCased as everywhere in the DSL (`map-size` sets `mapSize`).
Defaults for every setting are in the [DSL guide](detailed_dsl.md#4-the-advanced-block).

### 5.2 Values

- Strings: `"quoted"` with `\"` and `\\` escapes, or bare identifiers.
  Identifiers start with a letter, `_` or `$` and may contain letters, digits,
  `_`, `$`, `.`, `-` and `/`.
- Numbers and booleans: `capacity=8`, `pinned=true`.
- Colors: `color=#f59e0b`.
- Lists: `items=[a, b, "c d"]`.
- Flags: a bare word such as `long-running` or `collapsed` becomes `true`.
  Keys are converted to camelCase, so `dead-letter=x` sets `deadLetter`.
- `@layer` at the end of a node or group statement sets its layer.
- `#` starts a comment only when followed by a space, another `#` or `!`;
  `#api` and `#f59e0b` are a selector and a color.

### 5.3 Edges

- A chain `a -> b -> c` creates two edges. `<-` reverses the direction and
  `<->` sets `bidirectional: true`.
- `: kind` names the edge kind. Without it the kind is `call`.
- `gw.public -> api` attaches the edge to the port `public` of `gw`. Ids may
  contain dots, so the port split only happens when the port exists.
- Undeclared endpoints are created as services (or the `defaultKind`). With
  `parse(text, { strict: true })` they are an error.
- An edge written inside a `group { }` block pulls endpoints declared at the
  top level into that group.

### 5.4 Groups

Nodes declared inside a block belong to the group and inherit its layer. Blocks
nest. `box` is `group ... collapsed`. Layout attributes on the group line
(`engine`, `dir`, `routing`, `nodeGap`, `rankGap`, `padding`, ...) become the
group's `layout` object; `layout=<engine>` is accepted as an alias of `engine`.

### 5.5 Primitive items

- `queue`, `stack`: `items=[a, b]` pre-fills the structure. The bare flag
  `orthogonal` stands the item boxes upright on the base box in the 3D
  perspective view (`queue orders orthogonal`, or for all of them
  `style queue orthogonal`). `capacity=N` is optional.
- `tree`: items are path strings (`items=[app, app/db, app/db/pool]`), which
  the tree micro layout expands into nested nodes. Nested JSON objects
  `{ id, label, children }` work as well.
- `topic`: `partitions=3` draws three partition slots.

### 5.6 API

```js
import { parse, stringify, tokenize, validate, DslError } from 'systemviz/dsl';

try {
  // strict: reject typos and undeclared elements (section 4.10)
  const model = parse(text, { strict: true, defaultKind: 'service', registry });
} catch (e) {
  if (e instanceof DslError) console.log(e.line, e.column, e.message);
}

const text = stringify(viz.graph.toJSON());  // round-trips structure, not comments

const { valid, errors, model } = validate(text);   // DSL, JSON text or an object; never throws on bad input
```

`validate` is described in [section 4.9](#49-validation-and-normalization).

`stringify` writes layers, layout, nodes (with ports and tree items in the
shorthand forms), nested groups and edges. `parse(stringify(model))` normalizes
to the same model. Custom statements are added with
`registry.registerDslKeyword()` (see [section 15](#15-extending-systemviz)).

---

## 6. The `SystemViz` object

`createSystemViz(container, options)` returns a `SystemViz`. `container` is the
element to draw in, a `<canvas>` to draw into (three.js renderer only, see
[section 12.1](#121-threejs-renderer)), or `null` for headless use.

### 6.1 Options

| Option | Default | Meaning |
|---|---|---|
| `renderer` | SVG renderer | a renderer factory: `threeRenderer(opts)`, `svgRenderer(opts)` or your own |
| `layout` | `{}` | layout options merged over the model's `layout` (see [section 7](#7-layout)) |
| `theme` | `'light'` | `'light'`, `'dark'`, a registered theme id, or a partial theme object |
| `traffic` | `{}` | traffic engine options (see [section 8.6](#86-options)) |
| `transition` | `{ duration: 400 }` | milliseconds for animated position changes |
| `clock` | `'raf'` | `'manual'` disables the animation loop; call `viz.tick(now)` yourself |
| `autoLayout` | `true` | re-run the layout when the structure changes |
| `registry` | a fresh default registry | share a registry with custom kinds, engines, sources |
| `hooks` | `{}` | see below |
| `plugins` | `true` | install interaction plugins registered on the registry |

Hooks:

| Hook | Called |
|---|---|
| `onBeforeLayout(graph, options)` | before every layout run |
| `onAfterLayout(scene)` | after the scene was applied |
| `onTraversal(ev)` | for every traversal; return `false` to drop it |
| `onFrame(state, viz)` | every frame with the traffic state |
| `colorizeNode(node, stats, theme)` | returns the color of a node (replaces the heat coloring) |

### 6.2 Methods

| Method | Returns | Description |
|---|---|---|
| `load(model, { format, strict }?)` | `Promise<scene>` | replace the model and lay it out. `model` is an object or JSON/DSL text; `format` is `'auto'` (default), `'json'` or `'dsl'`; `strict: true` rejects typos ([section 4.10](#410-strict-mode)) |
| `relayout(options?)` | `Promise<scene>` | merge options and run the layout again; a running layout is aborted |
| `ready()` | `Promise<scene>` | resolves when no layout is pending |
| `update(event)` | boolean | apply one structural event ([section 9](#9-structural-events-and-the-graph-api)) |
| `update(graph => { ... })` | | run several graph mutations as one batch with one relayout |
| `op(nodeId, op, ...args)` | result | run a primitive operation ([section 10](#10-primitives-and-operations)) |
| `expand(id)`, `collapse(id)`, `toggle(id)` | | box drill-down |
| `connect(source)` | disconnect function | attach an input source ([section 11](#11-connecting-live-data)) |
| `tick(now?)` | traffic state | advance one frame manually |
| `select(id)`, `hover(id)` | | set the selection or hover (renderers call these on click and pointer move) |
| `focus(id)` | pick list | point the camera at a node and push it onto the pick list (three.js renderer) |
| `unfocus({ all? })` | pick list | pop the pick list and return to the previous pick, or to the overview when it is empty; `all` clears it |
| `fit()` | | fit the camera or viewBox to the scene |
| `resize()` | | call after the container changed size |
| `setTheme(theme)` | `Promise<scene>` | switch theme at runtime |
| `toSVG()` | string | the current scene as SVG, whatever the renderer |
| `dispose()` | | stop the clock, abort layouts, disconnect sources, free GPU resources |

Properties: `viz.graph` (the `SystemGraph`), `viz.scene` (last
`PositionedScene`), `viz.traffic` (the `TrafficEngine`), `viz.renderer`,
`viz.registry`, `viz.theme`, `viz.selected`, `viz.hovered`, `viz.layoutOptions`
and `viz.layers` (layer operations, [section 12.1](#121-threejs-renderer)).

### 6.3 Events

`viz.on(type, handler)` returns an unsubscribe function; `once` and `off` exist too.

| Event | Payload | When |
|---|---|---|
| `layout` | scene | a layout was applied |
| `change` | `{ type, id, structural }` | the graph changed |
| `traversal` | traversal | a traversal was accepted |
| `op` | `{ node, op, args, result }` | a primitive operation ran |
| `frame` | traffic state | every tick |
| `select`, `hover` | id or `null` | selection changed |
| `focus` | `{ id, picks }` | the pick list changed; `id` is the focused node or `null` for the overview |
| `connect`, `disconnect` | source | a source was attached or detached |
| `error` | Error | a layout, source or event failed (invalid structural events never throw out of the loop) |

---

## 7. Layout

Layout options use one vocabulary for all engines, including the dagre and ELK
adapters:

| Option | Default | Meaning |
|---|---|---|
| `engine` | `layered` | `layered` (Sugiyama), `tree` (tidy tree), `grid`, `force`, `manual`, `dagre`, `elk` or a custom id |
| `direction` | `DOWN` | main flow direction: `DOWN`, `RIGHT`, `UP`, `LEFT` (`dir` in the DSL) |
| `routing` | `orthogonal` | `orthogonal` (axis-aligned with channels between ranks), `straight`, `polyline`, `elk` with the ELK adapter, or a custom router |
| `strategy` | `joint` | `joint` lays all layers out together and splits by `z`, so nodes stay aligned across planes. `independent` lays each layer out on its own, centred |
| `nodeGap` | 40 | gap between nodes in the same rank |
| `rankGap` | 70 | gap between ranks |
| `edgeGap` | 12 | gap between parallel edge segments |
| `padding` | 24 | inner padding of groups and layers |
| `layerGap` | 160 | vertical distance between layer planes |
| `scale` | 1 | multiplier applied to the final scene |
| `headerHeight` | 22 | space reserved for a group label |
| `seed` | | seed for the force engine |
| `columns` | | grid engine |
| `iterations` | 12 | force and ordering iterations |
| `compact` | | layered: pull nodes towards their successors |
| `engineOptions` | | passed through to adapters untouched |

The `manual` engine places every node and group that has `x` and `y` with its
center there; elements without coordinates go in a grid below them. The
result is centered on its extent, so keep coordinates non-negative, and if
the scene must not shift while groups grow, let fixed elements hold the
extremes.

The pipeline is:

1. **Sizes**: each node gets the size of its kind, or the size computed by its
   micro layout (queues grow with their items, trees with their depth).
2. **Compound layout**: groups are laid out bottom-up. Children first, then the
   container is sized with padding and a header, then the parent level treats
   the container as one node. Collapsed boxes are single nodes and edges into
   hidden children are lifted to the box (`modelFrom` / `modelTo` keep the
   original endpoints).
3. **Layers**: with the `joint` strategy the whole graph is laid out once and
   every node gets `z = layer.z × layerGap`. With `independent` every layer is
   laid out separately.
4. **Routing**: edges inside a plane use the router. The orthogonal router
   uses the channel between ranks, offsets parallel edges, respects ports
   with short stubs and draws self-loops. Edges across layers get a vertical
   riser between the planes.
5. **Post-processors** registered on the registry may rewrite the scene
   (bundling, nudging, alignment).
6. **Scale**.

The whole pipeline is async and honours an `AbortSignal`, so engines can run in
Web Workers. `viz.relayout()` aborts a superseded run; the previous scene stays
on screen until the new one is ready.

Engines can also be called directly:

```js
import { runLayout, layeredLayout, SystemGraph, createRegistry, lightTheme } from 'systemviz';

const graph = new SystemGraph().replace(model);
const scene = await runLayout(graph, { registry: createRegistry(), theme: lightTheme, options: { direction: 'RIGHT' } });
scene.nodes.forEach((n) => console.log(n.id, n.x, n.y, n.z));
```

A `PositionedScene` has `nodes`, `groups`, `edges` (each with `points` in 3D),
`layers`, `bounds`, `options`, `revision` and `nodeById` / `groupById` /
`edgeById` maps.

---

## 8. Traffic

### 8.1 Traversals

A traversal is one request or message moving along an edge:

```js
viz.traffic.emit({
  from: 'api', to: 'orders',  // node ids (a group id works for collapsed boxes)
  kind: 'publish',            // picks the edge when several connect the same pair; also the particle look
  edge: 'api->orders',        // optional explicit edge id instead of from/to/kind
  status: 'ok',               // 'ok' | 'error' | any string; 'error' colors the particle and counts as an error
  duration: 120,              // ms the operation took; drives particle speed and wins over the edge's latency
  size: 2048,                 // bytes; drives particle size (log scale)
  payload: 'order-1',         // item carried into a queue or stack
  traceId: 't1',              // correlates particles of one trace
  ts: Date.now(),             // epoch ms; defaults to now
  color: '#fff',              // explicit particle color
  attrs: {},                  // anything else
});
viz.traffic.emit([ev1, ev2]); // arrays are fine
```

What a traversal does:

- A particle spawns on the matching edge. How long it takes to cross depends
  on how long the operation takes (`duration`, or the edge's `latency`); see
  [Time and latency](#87-time-and-latency).
- When no edge matches, the reverse direction is tried (a `reply` travels
  back along the call edge, and any traversal on a `bidirectional` edge
  travels the right way). Otherwise an `unroutable` event fires, or an edge
  is created when `autoEdges` is on.
- The edge kind's operation fires: `publish` / `enqueue` enqueue the payload
  into the target queue on arrival, `consume` / `dequeue` dequeue from the
  source on departure, `push` / `pop` drive stacks, and `move` does both ends
  (dequeue on departure, enqueue on arrival). Topics fan out one traversal per
  outgoing edge. A custom edge kind binds its operations with `op`, `opAt` and
  `opTarget`, or several with `ops: [{ op, at, target }]` (see
  [section 15](#15-extending-systemviz)).
- The target's heat and request rate increase; `status: 'error'` also raises
  its error ratio. Heat decays at `heatDecay` per second and tints the node
  from its base color towards the theme's `heat.hot` and `heat.error` colors.

### 8.2 Modes

- **Event mode** draws one particle per traversal. It is exact and right for
  up to a few hundred events per second.
- **Rate mode** draws a steady particle density per edge proportional to its
  throughput, in the style of Netflix Vizceral. Use it for metrics-driven
  pictures or when traffic is too dense to animate individually.

```js
viz.traffic.setMode('event' | 'rate' | 'auto');   // default auto
viz.traffic.setRate('api->orders', 25, { errorRatio: 0.05 });  // metrics driven
```

In `auto` mode the engine switches to rate mode when the incoming rate exceeds
`autoThreshold` events per second (default 150) and back when it drops below
`autoThreshold × autoHysteresis`. Calling `setRate` with a positive rate also
switches to rate mode. Live particles are capped at `maxParticles`.

### 8.3 Replay, speed and pause

Every traversal is kept in a ring buffer of `logSize` entries (default 20000).

```js
viz.traffic.replay({ from: Date.now() - 30000, speed: 4 });
viz.traffic.pause(); viz.traffic.play(); viz.traffic.setSpeed(2);
viz.traffic.seek(ts);
viz.traffic.live();                    // back to live traffic at 1×; live({ speed: 0.5 }) keeps a slow motion
const { mode, playing, speed, time, start, end, elapsed } = viz.traffic.timeline;
```

While replaying, new live traversals are still logged but not drawn.
Structural events are applied immediately in both modes.

**Speed and pause work live too.** The engine runs a play clock that advances
`dt × speed` per frame while playing, in live and replay mode alike: particles
move by it, heat decays by it and rate mode spawns by it. So
`viz.traffic.setSpeed(0.25)` puts live traffic in slow motion and `pause()`
freezes every particle where it is (`setSpeed(0)` does the same);
`timeline.elapsed` is that clock's total, in ms. Events that arrive while
paused still spawn their particles, which wait at the start of the edge:
operations bound to the spawn (`consume` dequeues) run at once, those bound to
the arrival (`publish` enqueues) after `play()`. `setSpeed` rejects negative
and non-finite values. A source that simulates time itself can run its clock
at the same speed and keep its events in step with the particles (the Blazor
example does, [section 20](#20-the-blazor-server-example)). Transitions,
camera moves and the pulse of long-running nodes keep real time.

### 8.4 Statistics

```js
const stats = viz.traffic.statsFor('api');     // { heat, errorHeat, rate, errorRatio, count, errors, inflight, lastTs }
viz.traffic.nodeStats; viz.traffic.edgeStats; // Maps by id
viz.traffic.state();                           // the full per-frame state
```

The per-frame state passed to `onFrame`, the `frame` event and renderers
contains `now`, `dt`, `particles`, `nodeStats`, `edgeStats`, `mode`,
`eventsPerSecond` and `timeline` (with the play clock's `elapsed`).

### 8.5 Engine events

`viz.traffic.on(type, fn)` with `structural`, `op`, `traversal`, `spawn`,
`arrive`, `unroutable`, `frame` and `mode`.

### 8.6 Options

Passed as `createSystemViz(el, { traffic: { ... } })`:

| Option | Default | Meaning |
|---|---|---|
| `mode` | `auto` | `auto`, `event`, `rate` |
| `maxParticles` | 5000 | cap on live particles |
| `minTravel`, `maxTravel` | 350, 1500 | shortest and longest screen time in ms (`log` and `clamp` scales) |
| `defaultTravel` | 700 | screen time in ms when neither the event nor the edge gives a time |
| `timeScale` | `log` | how real durations map to screen time: `log`, `linear`, `clamp`, an object or a function ([section 8.7](#87-time-and-latency)) |
| `heatDecay` | 1 | per second of play time |
| `autoThreshold`, `autoHysteresis` | 150, 0.6 | auto mode switching |
| `logSize` | 20000 | replay buffer |
| `autoEdges` | false | create edges for unroutable traversals |
| `sizeScale(size)` | log scale | particle size from payload size |
| `seed` | 7 | deterministic randomness for rate mode and latency ranges |

### 8.7 Time and latency

The engine keeps two kinds of time apart:

- **Sim time** is how long an operation really takes, in ms. It comes from a
  traversal's `duration`, or from `latency` declared in the model.
- **Screen time** is how long the particle takes to cross the edge. The
  **time scale** turns sim time into screen time, and the edge's `speed`
  multiplier is applied after that.

Sim time is looked up in this order, and the first one found wins:

1. the traversal's `duration`
2. the edge's `latency`
3. `latency` in the edge's `style`, then in `styles` (`#id`, `edge.<kind>`, `<kind>`)
4. `latency` on the registered edge kind
5. nothing: the particle takes `defaultTravel` ms

`latency` is a number of ms, or a `[min, max]` range from which each particle
takes a random value (reproducible through `seed`). Declaring it in the model
means a diagram shows relative speeds without any durations in the event
feed, including in rate mode:

```
api -> redis : read latency=2
api -> db    : read latency=25
api -> s3    : write latency=[80, 400]
style edge.publish latency=8
```

`traffic.timeScale` picks how sim time becomes screen time:

| Value | Screen time | Use it when |
|---|---|---|
| `'log'` (default) | each tenfold step in sim time adds the same amount, from `minTravel` at 1 ms to `maxTravel` at 10 s | operations span several orders of magnitude; 2 ms, 25 ms and 1.5 s all look different |
| `'linear'` | `sim * factor`, at least one frame (16 ms) | operations are within one or two orders of magnitude and true ratios matter |
| `'clamp'` | sim time itself, clamped to `minTravel`..`maxTravel` | you want the behavior from before `timeScale` existed |
| `(simMs) => screenMs` | whatever the function returns | none of the above fits |

The object forms take settings: `{ mode: 'log', domain: [1, 10000] }` sets the
sim-time range that is spread over `minTravel`..`maxTravel`, and
`{ mode: 'linear', factor: 20, max: 4000 }` sets the multiplier and an
optional cap. With the defaults, `log` gives about 550 ms on screen for a
5 ms operation, 840 ms for 50 ms, 1060 ms for 300 ms and 1300 ms for 2 s.

Each particle carries its sim time as `particle.duration`, and
`createTimeScale(option, { minTravel, maxTravel })` returns the same function
the engine uses.

---

## 9. Structural events and the graph API

Structural events change the model while the visualization runs. They travel
on the same channel as traversals (`viz.traffic.emit`, `viz.connect` sources)
or go straight to `viz.update(event)`:

| Event | Shape |
|---|---|
| `node.add` | `{ type, node: { id, kind, layer?, parent?, ... } }` |
| `node.update` | `{ type, id, patch }` |
| `node.remove` | `{ type, id }` (incident edges are removed too) |
| `edge.add` | `{ type, edge: { from, to, kind?, id? } }` |
| `edge.update` | `{ type, id, patch }` |
| `edge.remove` | `{ type, id }` |
| `group.add` | `{ type, group: { id, children?, layout?, collapsed? } }` |
| `group.update` | `{ type, id, patch }` |
| `group.remove` | `{ type, id, dissolve?: boolean }` (`dissolve` defaults to true and moves the children to the parent; `dissolve: false` removes them) |
| `group.expand`, `group.collapse`, `group.toggle` | `{ type, id }` |
| `layer.add` | `{ type, layer: { id, z } }` |
| `layer.remove` | `{ type, id }` (its elements move to the lowest remaining layer) |
| `model.replace` | `{ type, model }` |
| `primitive.op` | `{ type, id, op, args }` |

Structural changes schedule one relayout per microtask, so a batch of events
costs one layout. Item changes (push, enqueue, tree insert) are not structural
and only refresh the micro layouts in place.

`viz.graph` is a `SystemGraph` you can also mutate directly:

```js
viz.update((g) => {
  g.addLayer({ id: 'cache', z: 1 });
  g.addNode({ id: 'redis', kind: 'cache', layer: 'cache' });
  g.addEdge({ from: 'api', to: 'redis', kind: 'read' });
  g.setParent('redis', 'stores');
});
viz.graph.getNode('api'); viz.graph.edgesOf('api'); viz.graph.findEdge('api', 'redis', 'read');
viz.graph.childrenOf('stores'); viz.graph.descendantsOf('stores'); viz.graph.ancestorsOf('redis');
viz.graph.layerOf('redis'); viz.graph.collapsedAncestor('worker'); viz.graph.visibleId('worker');
viz.graph.toJSON(); viz.graph.clone();
```

The graph emits `change` events with `structural: true | false`.

---

## 10. Primitives and operations

| Primitive | Fields | Operations |
|---|---|---|
| `stack` | `items`, `capacity` (optional) | `push(item)`, `pop()`, `peek()`, `clear()` |
| `queue` | `items`, `capacity` (optional), `deadLetter` | `enqueue(item)`, `dequeue()`, `peek()`, `clear()` |
| `topic` / `bus` | `partitions` | `publish(item)` (fans out), `enqueue` (alias), `dequeue` (no-op) |
| `tree` | `items` (nested `{ id, label, children }` or path strings), `collapsed` | `insert(item, parentId?)`, `remove(id)`, `expand(id)`, `collapse(id)`, `toggle(id)` |
| `box` | `children` | `viz.expand / collapse / toggle` |

```js
viz.op('frames', 'push', 'parse');
viz.op('orders', 'enqueue', { id: 'm1', label: 'order 1' });
viz.op('events', 'publish', 'e1');
viz.op('config', 'insert', 'pool', 'app/db');   // path mode: adds "app/db/pool"
viz.op('config', 'remove', 'app/db');           // removes the subtree
```

Items can be any value; strings become `{ id, label }`. Behaviour worth knowing:

- Item changes update `viz.scene` at once, and the renderer redraws them at
  most once per frame, through its `updateItems` fast path when it has one: a
  burst of operations costs one redraw, and nodes, edges and labels are not
  rebuilt.
- A full queue reports an overflow instead of growing. When the queue has a
  `deadLetter` node, the item is sent there as an `error` traversal along the
  edge between them (or enqueued directly when there is no edge). The FastAPI
  example shows this during its surge phase.
- Queues and stacks draw up to 12 slots and show a `+n` badge beyond that, in
  SVG and in 3D (on top of an upright column, or at the corner of a flat base).
- A flat queue given an explicit `width` wider than its slots spreads them
  evenly over it, one cell per unit of capacity (or per drawn slot), so slots
  keep their places as it fills: a long, flat trough fills end to end.
- A `move` traversal between two queues dequeues the source's head when the
  particle leaves and enqueues the payload into the target when it lands, so
  one event carries an item from one queue to another (see
  [section 10.2](#102-dead-letter-queues)).
- A node's `itemColor` style colors its items instead of the theme's
  `item.fill`, in SVG and in 3D: red letters in a dead-letter queue, for example.
- A topic's `publish` emits one `consume` traversal per outgoing edge, so the
  server only has to send the publish.
- Tree `insert` under a path-string parent keeps the items as paths; under an
  object parent it nests. `remove` deletes the item and its subtree.
- Every operation is also available as a stream event:
  `{ "type": "primitive.op", "id": "orders-dlq", "op": "clear" }`.

### 10.1 Orthogonal queues, stacks and trees

With `orthogonal: true` (DSL flag `orthogonal`, or `style queue orthogonal` /
`style stack orthogonal` for every node of the kind), a queue's slots, a
stack's frames and a tree's nodes stand **upright on top of the base box**
instead of lying on its top face. A stack pops from the top, a queue dequeues
from the bottom and the items above move down, and a tree grows upward and
branches. The base box stays flush on its layer plane at a fixed size, so the
node grows upward only. Tall columns shrink their items (`uprightHeight`,
`uprightMinScale`), and past that the layers above move up to make room. This
only shows in the perspective camera of the three.js renderer: the top view
and the SVG renderer draw the items flat, shrunk to fit the base, and
`viz.renderer.setCamera()` redraws them to match. See
[the DSL guide](detailed_dsl.md#5-orthogonal-queues-stacks-and-trees) for the details
and every way to set the flag.

```json
{ "id": "frames", "kind": "stack", "items": ["main", "handle"], "orthogonal": true }
```

**`capacity` is optional** on queues and stacks:

| | with `capacity` | without `capacity` |
|---|---|---|
| stack | fixed height of `capacity` frame slots; older frames beyond it are hidden and counted in `meta.hidden` | grows with its frames (up to 12 drawn, the rest counted) |
| queue | one slot per unit of capacity (up to 12), empty ones drawn as ghosts; `enqueue` past it overflows to `deadLetter` | unbounded: one slot per item (up to 12, the rest in `meta.overflow`), a single ghost slot when empty; never overflows |

A node without `capacity` changes size as items arrive, which triggers a
relayout. Give it a `capacity` when it receives a lot of live traffic and you
want the layout to stay still. An unbounded `orthogonal` queue with an
explicit `width` and `height` also stays put: its base keeps that size, its
column grows upward (up to 12 slots and a `+n` badge), and it only relayouts
if the column would push a layer above it.

### 10.2 Dead-letter queues

There are two ways to model a dead-letter queue (DLQ).

**Overflow DLQ.** Give a bounded queue a `deadLetter` node. An `enqueue` past
its `capacity` reports an overflow, and the item travels to the DLQ as an
`error` traversal (along the edge between them, or is enqueued directly when
there is none). Use this when "dead letter" means "no room".

**Per-queue DLQ with a redrive.** In most brokers (SQS, Service Bus, RabbitMQ),
each queue has its own DLQ. Consumers send it the messages they give up on,
and a redrive later sends them back to the queue they came from. Model it as a
second queue next to the first, with these edges:

- `enqueue` edges from the consumers to the DLQ, for the failures (send them
  with `status: 'error'` so the particles are red);
- one `move` edge from the DLQ back to its queue, for the redrive.

```json
{
  "nodes": [
    { "id": "orders", "kind": "queue", "orthogonal": true, "width": 120, "height": 92 },
    { "id": "orders.dlq", "kind": "queue", "orthogonal": true, "width": 120, "height": 92,
      "style": { "color": "#3a0a10", "itemColor": "#e5484d" } },
    { "id": "worker", "kind": "service" }
  ],
  "edges": [
    { "from": "orders", "to": "worker", "kind": "consume" },
    { "from": "worker", "to": "orders.dlq", "kind": "enqueue" },
    { "from": "orders.dlq", "to": "orders", "kind": "move" }
  ]
}
```

In the DSL, the same scene is:

```
queue orders orthogonal width=120 height=92
queue orders.dlq orthogonal width=120 height=92
service worker
orders -> worker : consume
worker -> orders.dlq : enqueue
orders.dlq -> orders : move
style #orders.dlq color=#3a0a10 item-color=#e5484d
```

The traffic is then:

```js
viz.traffic.emit({ from: 'orders', to: 'worker', kind: 'consume', payload: 'm1' });
// the worker gives up on m1
viz.traffic.emit({ from: 'worker', to: 'orders.dlq', kind: 'enqueue', status: 'error', payload: 'm1' });
// later, a redrive: orders.dlq loses its head now, orders gets m1 when the particle lands
viz.traffic.emit({ from: 'orders.dlq', to: 'orders', kind: 'move', payload: 'm1' });
// or drop the dead letters
viz.traffic.emit({ type: 'primitive.op', id: 'orders.dlq', op: 'clear' });
```

The DLQ is FIFO like any queue: `move` takes its oldest letter. Both ends of a
`move` need queue operations (`dequeue` on the source, `enqueue` on the
target), so it works between queues, and into topics, but not from a stack.
[The Blazor Server example](#20-the-blazor-server-example) uses this pattern for
four queues.

---

## 11. Connecting live data

`viz.connect(source)` returns a function that disconnects. Accepted forms:

| Form | Example |
|---|---|
| SSE URL | `viz.connect('/events')` (any `http(s)://` or relative URL) |
| WebSocket URL | `viz.connect('wss://host/ws')` |
| spec object | `viz.connect({ type: 'poll', url: '/api/events', interval: 1000 })` |
| async iterable or iterable | `viz.connect(eventGenerator())` |
| function | `viz.connect((sink) => { const t = setInterval(() => sink.emit(...), 100); return () => clearInterval(t); })` |
| `Source` object | `{ start(sink) { ...; return stop } }` |

Messages are JSON: one event, an array of events, or `{ "events": [...] }`.
Traversals (objects with `from` and `to`) go to the traffic engine, objects
with a `type` go to `viz.update()`, and `primitive.op` goes to `viz.op()`.
Malformed events surface as `error` events on the viz.

Built-in sources (also exported from `systemviz/adapters`):

| Source | Options |
|---|---|
| `sseSource(url, opts)` | `parse`, `withCredentials`, `eventName` (default `message`), `EventSource` (injected class) |
| `websocketSource(url, opts)` | `parse`, `protocols`, `reconnect`, `reconnectDelay` (1000 ms), `onOpen(ws)`, `WebSocket` |
| `pollSource(url, opts)` | `interval` (1000 ms), `cursor` (default true: appends `?since=<last ts>`), `cursorParam`, `headers`, `parse`, `fetch` |
| `iterableSource(iterable)` | any sync or async iterable of events |
| `functionSource(fn)` | `fn(sink)` returning a stop function |
| `timerSource(produce, interval)` | calls `produce()` every interval and emits what it returns |

Spec objects use the same names: `{ type: 'sse' | 'websocket' | 'poll' | 'iterable' | 'function' | 'timer', ... }`.
Custom types come from `registry.registerSource(type, factory)`. `parseMessage`
and `dispatch` are exported for custom transports.

---

## 12. Renderers

A renderer is a factory `(ctx) => instance`. The default is the SVG renderer;
pass `renderer: threeRenderer()` for WebGL.

### 12.1 three.js renderer

```js
import { threeRenderer } from 'systemviz/three';
const viz = createSystemViz(el, { renderer: threeRenderer({ camera: 'perspective', controls: true, labels: 'sprite' }) });
```

| Option | Default | Meaning |
|---|---|---|
| `camera` | `orthographic` | `orthographic` (top view) or `perspective` |
| `controls` | false | `true` loads OrbitControls from `three/addons` lazily; or pass a controls class. Dragging swivels the camera around the point it looks at |
| `pan` | false | let the controls pan (right drag). Off by default, so the pivot is always the scene origin or the picked node |
| `labels` | `sprite` | `sprite` (canvas sprites), `none`, or `(node, theme) => Object3D` for troika or HTML labels |
| `layerPlanes` | true | draw translucent planes per layer |
| `arrows` | true | arrow heads |
| `shadows` | model's `advanced.shadow.enabled` | turn shadows on or off, overriding the model ([section 4.8](#48-lights-materials-shadow-and-effects)) |
| `pixelRatio`, `antialias`, `alpha` | | WebGL renderer settings |
| `interactive` | true | picking: click selects, pointer move hovers |
| `picking` | model's `advanced.flags.picking`, else `view.picking`, else true | click also points the camera at the node; Escape goes back (see below) |
| `maxParticles` | 5000 | instanced particle pool |
| `autoFit` | true | fit the camera to the first layout (later layouts keep the camera where it is) |
| `transition` | 400 | ms for animated moves |
| `createRenderer(canvas)` | WebGLRenderer | inject a renderer, for example a WebGPURenderer. `canvas` is the `<canvas>` passed to `createSystemViz`, else `undefined`. No custom shaders are used; the `environment` and `bloom` effects need a WebGLRenderer and are skipped otherwise |

**Rendering into your own `<canvas>`.** Pass the canvas itself as the container and
the three.js renderer draws into it instead of creating a canvas of its own:

```js
const canvas = document.querySelector('canvas#scene');
const viz = createSystemViz(canvas, { renderer: threeRenderer({ controls: true }) });
await viz.load(sceneText);
```

The canvas keeps its styles and its place in the page and is not removed by
`viz.dispose()`; the WebGL context is still released. Give the canvas a CSS size
(for example `width: 100%; height: 400px`) to make it follow layout changes; a
canvas sized only by its `width`/`height` attributes keeps that size, and the
renderer pins it in CSS so a pixel ratio above 1 doesn't make it grow. Picking and
OrbitControls attach to the canvas. A custom `createRenderer` should create its
renderer on the canvas it receives (`new WebGPURenderer({ canvas })`); if it
doesn't, systemviz warns and doesn't attach the other canvas. The SVG renderer
can't draw into a canvas, so `createSystemViz(canvas)` without a `renderer` throws.

Nodes are drawn with one `InstancedMesh` per shape and material, edges as merged line
geometry (or tubes for edges with a `material`), particles as one instanced mesh, items (frames, slots, tree nodes)
as small instanced boxes. Selection highlights the node with the theme's
`selection` color. With the perspective camera, the frames and slots of
`orthogonal` queues, stacks and trees stand upright on their base box ([section 10.1](#101-orthogonal-queues-stacks-and-trees)).
A `RectAreaLight` makes the renderer load `RectAreaLightUniformsLib` from
`three/addons` once (WebGL only).

Layer operations (also on `viz.layers`):

```js
viz.layers.explode(2);      // multiply the vertical distance between planes
viz.layers.stack();         // normal stacking
viz.layers.collapse();      // all layers flattened to one plane
viz.layers.isolate('data'); // hide the other layers (null to show all)
viz.layers.fade('edge', 0.2);
viz.layers.reset();
viz.renderer.setCamera('perspective');
```

Pick navigation is on by default (turn it off with `advanced.flags.picking:
false`, DSL `advanced { flags picking=false }`, or `threeRenderer({ picking:
false })`). Clicking a node, or an upright column standing on one, flies the
camera to it: the top view centers and zooms on it, the perspective camera
keeps its viewing direction and moves closer. Every pick is pushed onto a
list (`viz.renderer.picks`, entries `{ id, x, y, z }`). Escape pops the list
and flies back to the previous pick, and from the first pick back to the
fitted overview. A click that ends an orbit drag does not pick, Escape typed
into a form field is ignored, and with several visualizations on one page
Escape applies to the one picked last. `viz.focus(id)` and `viz.unfocus()` do
the same from code, whether picking is on or off. `viz.renderer.pickAt(x, y)`
returns the node under a canvas point given in normalized device coordinates.

Camera pivot. The camera always looks at, and swivels around, one point: the
scene origin (0, 0) at the middle height of the layers by default, or the
picked node once you pick one (Escape returns to the previous pick, then to the
origin). Dragging orbits around that point and the wheel zooms toward it.
Panning would move the point away, so it is off unless you pass `pan: true`.

Camera stability. The camera only moves when you ask it to:

- `fit()` (and the first layout, with `autoFit`) frames the whole scene around
  the origin.
- Until the user orbits, pans, zooms or picks, a resize refits the scene to the
  new size. After that, resizes keep the view: the perspective camera stays
  put and the top view keeps its scale.
- Relayouts, live structural updates, item operations, theme changes and
  layer operations (`explode`, `stack`, `collapse`) never move a camera the
  user has moved.
- With a focused node, the camera shifts only by however far that node moved,
  keeping the user's orbit angle, distance and zoom. Item updates that leave
  the node in place do not touch the camera.
- `setCamera()` switches between the two cameras, and each one keeps its own
  view. Switching back returns to where that camera was.
- Starting to drag cancels a running camera flight.

### 12.2 SVG renderer

```js
import { svgRenderer, renderToString, describeScene } from 'systemviz/svg';
const viz = createSystemViz(el, { renderer: svgRenderer({ layerMode: 'oblique' }) });
```

| Option | Default | Meaning |
|---|---|---|
| `layerMode` | `auto` | `flat` (ignore z), `stack` (planes as rows, highest layer on top), `oblique` (2.5D shear); `auto` is `stack` for more than one layer |
| `layerGap` | 60 | gap between rows in stack mode |
| `oblique` | `{ x: 0.35, y: -0.5 }` | shift per world unit of z in oblique mode |
| `labels`, `arrows`, `layerPlanes` | true | toggles |
| `padding` | | viewBox padding |
| `interactive` | true | nodes get `tabindex` and `role="button"`; click selects |
| `transition` | 400 | CSS transition for moves |
| `title`, `className` | | `<title>` text and root class |

The live SVG renderer updates elements in place (ids are stable), pools
particle elements, fills nodes with their heat color and exposes `toString()`.
Every node has `<title>` accessibility text and the root has a `<desc>` built
by `describeScene(scene)`. `renderToString(scene, { theme, ...options })`
produces the same markup without a DOM, which is what `viz.toSVG()` uses when
the renderer is three.js.

### 12.3 Writing a renderer

```js
function myRenderer(options) {
  return (ctx) => ({            // ctx: { container, viz, theme, registry }
    id: 'mine',
    setScene(scene, { animate }) { /* positions changed */ },
    frame(state) { /* particles, nodeStats, edgeStats per frame */ },
    dispose() {},
    // optional: resize, fit, select(id), setTheme(theme), setLayerMode(mode, opts), isolateLayer(id), fadeLayer(id, opacity), toString()
  });
}
```

`updateItems(scene, { animate, nodes })` is an optional fast path: only the
`items`, `meta` and `rise` of the `nodes` changed (queue, stack and tree
operations), never positions, sizes or edges. It is called at most once per
frame; renderers without it get one `setScene(scene, { animate: true })`
instead. The three.js renderer rebuilds just its item boxes and `+n` badges.

Renderers never touch the model; they only read scenes and frame states.

---

## 13. The `<system-viz>` element

```html
<script type="module">import 'systemviz/element/define';</script>
<system-viz src="/model.json" stream="/events" renderer="three" camera="perspective" theme="dark"
            layout="engine=layered dir=right" fit></system-viz>
```

| Attribute | Meaning |
|---|---|
| `src` | URL of a JSON or DSL model (JSON by `.json` extension, content type or a leading `{`) |
| `dsl` | inline DSL text; otherwise the element's text content is parsed as DSL |
| `stream` | SSE or WebSocket URL passed to `viz.connect()` |
| `renderer` | `svg` (default) or `three` (loads `systemviz/three` lazily) |
| `camera` | `orthographic` or `perspective` for the three.js renderer |
| `theme` | theme id |
| `layout` | JSON (`{"engine":"tree"}`) or `key=value` pairs |
| `fit` | fit after loading |

Changing `stream`, `theme` or `layout` updates the running visualization;
changing the other attributes rebuilds it. The element bubbles `ready`
(`detail.viz`), `layout` (`detail.scene`), `select` (`detail.id`) and `error`
(`detail.error`). `element.viz` is the `SystemViz`, `element.loaded` resolves
after initialisation and `element.load(modelOrDsl)` replaces the model.

`import { defineElement, SystemVizElement } from 'systemviz/element'` registers
the class under a tag of your choice without side effects.

---

## 14. Themes

```js
import { lightTheme, darkTheme } from 'systemviz';
createSystemViz(el, { theme: 'dark' });
createSystemViz(el, { theme: { ...darkTheme, id: 'brand', kinds: { ...darkTheme.kinds, service: '#0ea5e9' } } });
viz.setTheme('light');
registry.registerTheme({ ...lightTheme, id: 'print', background: '#fff' });
```

A theme has `id`, `background`, `text`, `muted`, `layer` and `group` (`fill`,
`stroke`, `opacity`), `edge` (`color`, `width`, `opacity`), `particle`
(`color`, `size`), `heat` (`hot`, `error`, `scale`), `item` (`fill`,
`stroke`), `selection`, `kinds` (base color per node kind), `edgeKinds` and an
optional `font`. Partial objects are merged over the light theme.

---

## 15. Extending systemviz

All extension points live on a `Registry`. Registrations throw on duplicate
ids unless `{ override: true }` is passed, so plugins cannot clobber each other
silently.

```js
import { createRegistry, createSystemViz } from 'systemviz';
const registry = createRegistry();            // with all built-ins; { defaults: false } for an empty one
const viz = createSystemViz(el, { registry });
```

| Extension | Call | Contract |
|---|---|---|
| Node kind | `registerKind({ kind, shape, width, height, depth, color, aliases })` | shapes: `box`, `rounded`, `cylinder`, `bar`, `sphere`, `plane`, `hexagon`, `capsule`, `frame` |
| Primitive | `registerPrimitive({ kind, schema, defaults, layout, ops })` | `layout(node, ctx)` returns `{ width, height, depth, items, meta }`; `ops[name](node, ...args)` mutates the node and returns a result (`{ overflow, deadLetter }` and `{ fanout, item }` are understood by the viz) |
| Edge kind | `registerEdgeKind({ kind, color, dash, arrow, width, speed, latency, op, opAt, opTarget, ops })` | `op` is the primitive operation to fire, `opAt` is `spawn` or `arrive`, `opTarget` is `from` or `to`; `ops: [{ op, at, target }]` adds more, run after `op` (the built-in `move` is `dequeue` at spawn on `from`, then `enqueue` on arrival at `to`) |
| Layout engine | `registerLayout({ id, layout(graph, options, signal), capabilities })` | returns `{ nodes: Map<id, Rect>, edges?, ranks?, rankBands?, width, height }`; coordinates are centers |
| Router | `registerRouter({ id, route(req) })` | returns a 2D polyline from the source to the target rectangle |
| Post-processor | `registerPostProcessor({ id, process(scene, ctx) })` | may mutate or return a new scene |
| Theme | `registerTheme(theme)` | |
| Source | `registerSource(type, (sink, spec) => stop)` | used by `viz.connect({ type, ... })` |
| DSL keyword | `registerDslKeyword(word, ({ args, attrs, model, scope, line, declare }) => void)` | push elements into `model` and call `declare(id)` for ids that edges may reference |
| Plugin | `registerPlugin({ id, install(viz) })` | runs for every viz created with the registry; return a disposer |

A custom primitive end to end:

```js
registry.registerPrimitive({
  kind: 'ring',
  shape: 'rounded', width: 120, height: 60, depth: 20,
  defaults: { capacity: 4 },
  layout: (node) => ({ width: 120, height: 60, depth: 20, items: (node.items ?? []).map((it, i) => ({ id: it.id, label: it.label, x: i * 24 - 36, y: 0, width: 20, height: 20 })) }),
  ops: { add(node, item) { node.items = [...(node.items ?? []), item].slice(-node.capacity); return { added: item }; } },
});
registry.registerEdgeKind({ kind: 'ring-add', arrow: true, op: 'add', opAt: 'arrive', opTarget: 'to' });
registry.registerDslKeyword('ring', ({ args, attrs, model, scope, declare }) => {
  model.nodes.push({ id: args[0], kind: 'ring', layer: scope.layer, parent: scope.group, ...attrs });
  declare(args[0]);
});
```

Then `ring buffer capacity=4` in the DSL and `viz.op('buffer', 'add', 'x')` work
like the built-ins.

---

## 16. Adapter packages

### 16.1 `@systemviz/layout-dagre`

```js
import { registerDagre, dagreLayout } from '@systemviz/layout-dagre';
registerDagre(registry, { ranker: 'network-simplex', align: 'UL' });   // engine id "dagre"
const viz = createSystemViz(el, { registry, layout: { engine: 'dagre', direction: 'RIGHT' } });
```

Translates the shared vocabulary to dagre (`rankdir`, `nodesep`, `ranksep`,
`edgesep`), collapses parallel edges before layout (dagre can throw on three or
more) and returns ranks so the orthogonal router can use channels. Peer
dependency `@dagrejs/dagre` (MIT).

### 16.2 `@systemviz/layout-elk`

```js
import { registerElk, elkLayout, elkRouter } from '@systemviz/layout-elk';
registerElk(registry, { workerUrl: new URL('elkjs/lib/elk-worker.min.js', import.meta.url) });
const viz = createSystemViz(el, { registry, layout: { engine: 'elk', routing: 'elk' } });
```

Options: `elk` (an existing instance), `workerUrl` or `workerFactory` (run ELK
in a real Web Worker), `loader` (custom import), `algorithm` (default
`layered`) and `layoutOptions` (raw ELK options, highest precedence). The
`elk` router uses ELK's own edge sections instead of re-routing; cross-container
edges fall back to the straight router. `elkjs` is loaded lazily and only when
the engine runs. It is an optional peer dependency under the EPL-2.0 and is
never bundled; see the package README for the license notice.

### 16.3 `@systemviz/adapter-otel`

```js
import { spansToTraversals, otelSource, modelFromSpans, flattenSpans } from '@systemviz/adapter-otel';

viz.traffic.emit(spansToTraversals(otlpJson, { aliases: { 'orders-api': 'api' } }));
viz.connect(otelSource(sseSource('/otlp')));                 // convert on the way in
await viz.load(modelFromSpans(otlpJson));                    // bootstrap a diagram from traces
```

Span kinds map to traversals following the OpenTelemetry messaging
conventions: `CLIENT` spans become `call` from the service to its peer
(`peer.service`, `server.address`, `net.peer.name`, `db.system`, `db.name` or
`rpc.service`; database clients become `read`), `SERVER` spans
become `call` from the parent's service, `PRODUCER` spans become `publish` to
the messaging destination and `CONSUMER` spans become `consume` from it with
the queue dwell time in `attrs.queueDwell`. Input is OTLP JSON
(`resourceSpans[].scopeSpans[].spans[]`) or flat spans. Map options:
`serviceOf`, `peerOf`, `destinationOf`, `aliases`, `includeInternal`.

---

## 17. Headless use and testing

Everything but the WebGL renderer runs in Node:

```js
import { createSystemViz } from 'systemviz';
import { renderToString } from 'systemviz/svg';

const viz = createSystemViz(null, { clock: 'manual' });
const scene = await viz.load(model);
viz.traffic.emit({ from: 'api', to: 'orders', kind: 'publish', payload: 'm1' });
viz.tick(0); viz.tick(16); viz.tick(32);          // drive the clock yourself
console.log(viz.traffic.statsFor('orders'), viz.graph.getNode('orders').items);
writeFileSync('diagram.svg', renderToString(scene, { theme: viz.theme, layerMode: 'oblique' }));
```

With `clock: 'manual'` nothing moves until you call `viz.tick(now)`, which is
how the test suites step time deterministically. The three.js renderer accepts
`createRenderer` to inject a fake renderer for tests that need its scene graph
without WebGL. Its effects need a little more of the fake: `toneMapping` and
`toneMappingExposure` fields for tone mapping, and `isWebGLRenderer: true` (with
`getPixelRatio()`) for environment and bloom, whose GPU work tests usually
replace by mocking `three/postprocessing` and `three/environment` in the
library sources (see `test/three/postprocessing.test.js`).

---

## 18. Bundles and entry points

| Import | Contents | Needs `three` |
|---|---|---|
| `systemviz` | model, graph, layouts, primitives, traffic engine, SVG renderer, adapters, themes, utilities | no |
| `systemviz/three` | three.js renderer | yes |
| `systemviz/svg` | SVG renderer, `renderToString`, `describeScene`, `shapePath`, `makeProjection` | no |
| `systemviz/dsl` | `parse`, `stringify`, `tokenize`, `treePaths`, `DslError` | no |
| `systemviz/element` | `SystemVizElement`, `defineElement` (no side effects) | optional |
| `systemviz/element/define` | registers `<system-viz>` (side effect) | optional |
| `systemviz/adapters` | sources and `createSource`, `parseMessage`, `dispatch` | no |
| `systemviz/schema.json` | JSON Schema of the model | no |

Files in `dist/`:

- unbundled ES modules mirroring `src/` with `.d.ts` declarations and source
  maps, for bundlers (tree-shakeable, `sideEffects` limited to the element
  define entry);
- `systemviz.browser[.min].js`: one ESM file with `three` left as a bare import
  for import maps;
- `systemviz.iife[.min].js`: the `SystemViz` global with three.js,
  OrbitControls, and the RoomEnvironment and post-processing add-ons used by
  the `environment` and `bloom` effects bundled, plus `THIRD_PARTY_LICENSES`.

Size budgets enforced in CI: core (`createSystemViz` with the SVG renderer)
under 40 kB brotli, DSL under 8 kB, browser bundle under 60 kB.

---

## 19. The FastAPI example

`examples/fastapi-site` is a complete application using the library: a Python
server that serves the built bundle, a 35-node order-processing scene and a
simulator that streams traffic and structural changes.

```sh
corepack pnpm install && corepack pnpm build
pip install -r examples/fastapi-site/requirements-dev.txt
pnpm example            # http://127.0.0.1:8000
pnpm test:py            # pytest suite
```

What to look at on the page:

- four stacked planes with risers, a collapsed Fulfillment box, gateway ports,
  a dead-letter queue, a topic fanning out to four subscribers, a stack and a
  configuration tree;
- the phase buttons: surge fills the orders queue and overflows into the DLQ,
  scale-out expands the box and adds worker nodes and edges live, incident
  shows red particles and the payments retry loop, maintenance runs primitive
  operations;
- transports (SSE, WebSocket, polling), burst (auto rate mode), metrics rate
  mode, replay with speed control, the OpenTelemetry sample, layer explode and
  isolate, SVG export, the editable DSL panel and the inspector;
- the DSL panel's **Upload model** and **Sample** controls: load a JSON model
  or DSL file, which is checked with `validate()` first. Problems are listed
  with `line:column` or a model path, and an invalid model is not loaded. The
  `advanced-orthogonal.json` sample shows upright queues, stacks and a tree (switch to
  the perspective camera) and several three.js materials and lights.

The server side shows the event formats a backend has to produce: traversals
`{from, to, kind, status, duration, size, payload, traceId, ts}` and the
structural events of [section 9](#9-structural-events-and-the-graph-api). The
[example README](../examples/fastapi-site/README.md) lists every endpoint.

---

## 20. The Blazor Server example

`examples/advancedsample` is a .NET 11 Blazor Web App (Interactive Server) that
plays a simulated card-payments platform in 3D:

- a feed publishes fictitious payments into four queues;
- four worker pools that autoscale with their queue depth sit between the
  queues, calling external APIs on a raised layer;
- ledger writers commit to SQL Server;
- failures retry on a self-loop and end in the dead-letter queue of the queue
  they came from, which can send them back;
- a live HUD tracks it all.

Run it with `corepack pnpm build`, then
`dotnet run --project examples/advancedsample/src/AdvancedSample`
(http://localhost:5167). It needs the .NET 11 SDK (`examples/advancedsample/global.json`).

It shows several library features working together:

- **Pinned layout.** The `manual` engine with pinned node and group positions
  ([section 4.5](#45-groups-and-boxes)), so worker pools grow around their
  centers while the rest of the scene stays put.
- **Upright queues.** `orthogonal` queues with an explicit size, so message
  columns rise to 12 slots and a `+n` badge without relayouts
  ([section 10](#10-primitives-and-operations)).
- **Slow motion.** The simulation and the particles share one clock:
  `traffic.setSpeed()` follows the stream's speed markers, so 0.1×, 3× and pause
  apply to both ([section 8.3](#83-replay-speed-and-pause)).
- **Night look.** Tone mapping, environment light, fog, a lit ground and bloom
  ([section 4.8](#48-lights-materials-shadow-and-effects)).
- **Live scaling.** Instances arrive and leave as `node.add` / `edge.add` /
  `node.remove` events on a one-second autoscaler tick
  ([section 9](#9-structural-events-and-the-graph-api)).
- **Dead-letter queues.** Each queue has an upright DLQ in front of it whose
  messages are drawn red (the `itemColor` style, [section 4.7](#47-styles)). A
  replay sends them back along `move` edges, which dequeue from the DLQ and
  enqueue into the queue ([section 10.2](#102-dead-letter-queues)).

The C# simulation is deterministic and stamps every event with its sim time.
The page replays the stream through a small playout buffer
(`wwwroot/js/playout.js`), 250 ms behind the server. Speed, pause and queue
checkpoints travel inside the stream as markers. The
[example README](../examples/advancedsample/README.md) describes the protocol
and the simulation's tuning.

### 20.1 The dead-letter queues

| Stage | Reads from | Dead letters go to | Typical failures |
|---|---|---|---|
| Authorizers | `payments.received` | `payments.received.dlq` | malformed card data (poison), Card Network timeouts after the retries |
| FX converters | `payments.authorized` | `payments.authorized.dlq` | unsupported currency |
| Fraud screeners | `payments.converted` | `payments.converted.dlq` | Risk API timeouts after the retries (the "Risk API outage" chaos preset) |
| Ledger writers | `payments.screened` | `payments.screened.dlq` | duplicate key (SQL error 2627) |

**Replay** in the control bar sends every letter that has landed back into
the queue it failed from, oldest first, five per second per DLQ, as one `move`
traversal each. The stage that failed then takes the payment up again: a
poison payment fails again, a payment that hit an outage usually goes
through. **Purge** drops the letters that have landed in all four DLQs. Letters
still in flight land afterwards. Each stage card in the HUD shows the letters
waiting in its own DLQ, the ones in flight (`+n`) and the share of the last
minute's payments that it dead-lettered. The top bar and the KPI strip show the
totals.

### 20.2 Checking that the picture matches the simulation

The chip in the scene's bottom-right corner shows the frame rate, the
particles in flight and how far the page trails the server. Its tooltip
counts the playout's repairs:

- **guard heals:** a message was taken off a queue before its particle had
  visibly landed, and the guard removed it when it did;
- **depth corrections:** a queue differed from the stream's checkpoint twice in
  a row and was resized;
- **max queue drift:** the largest difference seen at any checkpoint.

All three stay at 0 when the page keeps up. Frames longer than about
250 ms ÷ the speed (about 80 ms at 3×) can let a consume run before its
message lands, and the guard then repairs it. This can happen while the
browser is busy elsewhere, for example while you take screenshots of the page.
Reload the page to reset the counters (and start a fresh simulation).

To test the sample, run `corepack pnpm test:dotnet` (xUnit, including a
recorded golden stream) and
`corepack pnpm vitest run test/scenario/advanced-example.test.js`, which plays the
recorded stream through the page's playout headlessly and requires zero
repairs.

---

## 21. Troubleshooting

- **"load() expects a model object"**: parse DSL text with `parse()` from
  `systemviz/dsl` before calling `load()`.
- **Nothing is drawn with the three.js renderer**: the container needs a
  height, and `three` must be installed (or use the IIFE bundle, which
  includes it). Check the `error` event on the viz.
- **Layers overlap in the top view**: use the default `strategy: 'joint'`;
  `independent` centres every layer on its own.
- **Particles pile up or the frame rate drops**: lower `autoThreshold` so auto
  mode switches to rate mode earlier, or reduce `maxParticles`.
- **An edge is not animated**: the traversal's `from`, `to` and `kind` must
  match an edge, or set `edge` explicitly; `unroutable` events on
  `viz.traffic` tell you which traversals were dropped. `autoEdges: true`
  creates missing edges.
- **A structural event is rejected**: `viz.on('error', ...)` reports the
  reason (unknown ids, duplicate ids); the visualization keeps running.
- **ELK runs on the main thread**: pass `workerUrl` to the ELK adapter.
- **The example page shows a yellow banner**: run `corepack pnpm build` so
  `packages/systemviz/dist` exists, or point `SYSTEMVIZ_DIST` at a build.
- **A `move` traversal reports `Kind "stack" has no operation "dequeue"`**: `move` dequeues from
  its source and enqueues into its target, so both must be queues (or the
  target a topic). Stacks use `push` and `pop`.
- **Items keep the theme color**: `itemColor` is a style key. Put it in the
  node's `style` or in a `styles` selector (`"#orders.dlq": { "itemColor": ... }`,
  DSL `style #orders.dlq item-color=...`), not on the node itself.
- **The Blazor example does not start**: install the .NET 11 SDK that
  `examples/advancedsample/global.json` asks for. If port 5167 is taken, stop
  the other process or pass another address:
  `dotnet run --project examples/advancedsample/src/AdvancedSample -- --urls http://localhost:5170`. Stop a
  running copy before building the same project again: both use its `obj/`
  folder.
- **The Blazor example shows an old look after a library change**: rebuild
  with `corepack pnpm build`, then reload with the cache bypassed
  (Ctrl+Shift+R), because the browser may keep the previous bundle.
- **The Blazor example's telemetry chip counts repairs**: see
  [section 20.2](#202-checking-that-the-picture-matches-the-simulation).
- **`GoldenStreamTests` fails after a change to the Blazor simulation**: if
  the change is intended, regenerate the fixture with
  `UPDATE_GOLDEN=1 dotnet test` in `examples/advancedsample` and commit it; the
  root vitest replay then checks the new recording.
