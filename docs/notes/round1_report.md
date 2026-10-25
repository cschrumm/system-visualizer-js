# A 3D system-flow visualization framework on three.js under Apache-2.0: feasibility, dependencies and package design

_Deep research on System Visualization Package, round 1  |  2026-10-18 08:39  |  model: anthropic/claude-opus-5.5 (effort xhigh)  |  web searches: 36, sources cited: 92  |  tokens: 2,097,108 in (1,590,194 cached) / 52,186 out  |  cost $4.26_
## Bottom line

**Is it possible?** Yes. Nothing you described needs anything exotic. Others have already built the core pieces, under licenses that work with Apache-2.0:

- **Animated traffic over a WebGL graph.** Netflix's Vizceral did this with three.js and is Apache-2.0.
- **Pushing particles along edges on demand.** The MIT-licensed 3d-force-graph library does this.
- **Describing architecture in a DSL.** LikeC4 (MIT) and D2 (MPL-2.0) do this.

No single open-source project combines all of these with live traversal hooks, message-queue primitives and a framework-agnostic design. That combination is your niche.

**Where the real difficulty is.** The hard parts are not the 3D rendering. They are:

1. Getting good orthogonal layouts. True orthogonal layout engines are either GPL or commercial.
2. Designing the event model and DSL so they stay simple.
3. Animating thousands of particles efficiently.
4. Keeping the license hygiene clean.

**Recommended dependencies.** Keep the shipped core at zero runtime dependencies.

- **three.js:** make it a peer dependency, not a bundled one.
- **Layout:** put it behind a pluggable interface. Ship a small built-in layered layout, a tree layout and data-structure micro-layouts, and offer @dagrejs/dagre (MIT) as the default hierarchical adapter.
- **ELK:** offer the Eclipse Layout Kernel (elkjs) for high-quality orthogonal routing, but only as an optional, never-bundled adapter. It is EPL-2.0 and about 466 KB gzipped.
- **Labels:** troika-three-text (MIT).
- **DSL:** a parser with no runtime dependency. Either generate it at build time with Peggy (MIT) or use Chevrotain, which is itself Apache-2.0.
- **Exclude:** anything LGPL, GPL or SSPL. That rules out libavoid-js, OGDF and Graphviz builds that you would have to bundle.

**3D design.** Treat 3D as "2.5D": lay out each layer in 2D and stack the layers on separate z-planes, with vertical risers for edges between layers. Research on whether full 3D graph layouts are easier to read is mixed at best. Separable layers are the part of 3D that clearly helps.

**SVG target.** Build SVG output as its own 2D renderer that reads the same layout result. three.js's SVGRenderer has no advanced shading, no textures and no shadows, and does all its work on the CPU.

**WebAssembly.** Don't use it for version 1. WebAssembly can't drive the DOM or WebGL without JavaScript glue, so you can't really "export the framework as WASM". Its only sensible use is a compute kernel for layout, running in a worker. Even then it adds Content-Security-Policy friction and conflicts with your "JavaScript only" goal. Design the layout interface as asynchronous and worker-friendly, so a WASM engine could be dropped in later.

**Packaging.**

- Author the code in plain ES modules with JSDoc types, and generate type declaration (`.d.ts`) files from them.
- Ship unminified ES modules for bundlers, which gives the best tree-shaking.
- Also ship minified and unminified browser bundles, both as an ES module and as an IIFE (a script-tag bundle).
- Validate the package with publint and attw.
- Publish through npm trusted publishing (OIDC). Long-lived tokens are effectively finished: classic tokens were revoked in December 2025, and 2FA-bypass tokens lose direct publishing around January 2027.

---

## 1. What you are actually building (and my assumptions)

Reading the memo as a specification, the requirements fall into seven groups:

1. **Model input:** a JSON format (the canonical form) and a text DSL that compiles to it. Both describe nodes, edges, nested subgraphs and layers.
2. **Layout:** hierarchical (layered, also called Sugiyama) and orthogonal styles, with scales, padding and spacing, laid out on a 3D stage with clear separation between layers.
3. **Primitives:** services, message queues, buses or topics, stacks, "stack boxes", trees, and nested containers, all of which can be transformed at runtime (push and pop, enqueue and dequeue, expand and collapse).
4. **Traffic:** animated traversals along edges, colored by the kind of call, plus node coloring driven by the traffic. This should cover message passing, queues, buses, call graphs, long-running services and loops.
5. **Hooks:** an outside application can push traversals and structural changes in, or the framework can pull from an endpoint.
6. **Extension points:** custom layouts, custom element types, renderers, and hooks into the layout pipeline.
7. **Distribution:** an Apache-2.0 npm package, JavaScript only, tree-shakeable, shipped minified and unminified, with three.js as a dependency, and only open-source dependencies that can be freely redistributed.

**Assumptions I made:**

- "JavaScript only" means plain JavaScript source with JSDoc types, no TypeScript source and no WebAssembly in the core.
- "Shaken down" means tree-shakeable.
- "Stack boxes" means vertically stacked frames or containers, like call-stack frames or nested boxes.
- I couldn't parse "internal". I treated it as the internal structure of a node that you can drill into, similar to how Vizceral moves from a global view to a region view to a service view.
- "Orthogonal" means right-angled edge routing, with an optional orthogonal node-placement style.

If any of these is wrong, the design changes only locally. The open questions at the end list them again.

---

## 2. Feasibility: what already exists

**Netflix Vizceral** is the closest ancestor of your idea.

- It is a WebGL component for animated traffic graphs, released under Apache 2.0 .
- It builds a global graph showing traffic into each region, including cross-region traffic. It has three levels of information, global, regional, and service-level, with clicking or double-clicking on a node bringing you one level deeper.
- However, Netflix says it is not using it internally and the project is not actively being worked on, and it pins a very old version of three, three@0.106.2.
- Because it is Apache-2.0, you can read it and even borrow code from it, as long as you keep its attribution notices. Vistio, a project built on it, adds replay, the ability to replay from any time in the past. That is a feature worth copying.

**3d-force-graph** (MIT) already shows the "pump a traversal along an edge" pattern on three.js.

- It uses ThreeJS/WebGL for 3D rendering and either d3-force-3d or ngraph for the underlying physics engine.
- Particles are distributed equi-spaced along the line, travel in the direction source > target, and can be used to indicate link directionality.
- An application can fire one on demand with `Graph.emitParticle(link)` .
- Its limitation for your purposes: the hierarchical mode only works correctly for DAG graph structures (without cycles), meaning graphs with no loops. Message flows almost always have cycles (request and reply, retries, loops), so you need real cycle handling.

**Reagraph** (Apache-2.0) is evidence that a three.js graph library under your license is a well-trodden path.

- It provides interactive graph rendering using Three.js and React Three Fiber with support for 2D/3D layouts, node clustering, edge bundling, and various interaction modes, under License: Apache-2.0.
- It only works with React. Your framework-agnostic target is a real differentiator.

**Graphier** (Apache-2.0) shows the performance pattern you will want. It describes itself as a lightweight React + Three.js WebGL graph renderer — 2D/3D force layout in a Web Worker, instanced meshes (2 draw calls), aimed at graphs of 10,000 or more nodes.

**LikeC4** (MIT) is the best model for the DSL-plus-toolchain side.

- It is structured as a tightly-integrated monorepo of purpose-built packages where each layer has a single responsibility: the language package owns the DSL grammar and Language Server Protocol implementation (built on Langium), the core package owns the typed model and view computation, the layouts package owns Graphviz-based positioning.
- It also supports dynamic views that include only the elements relevant to each view.

**D2** (MPL-2.0) is the best reference for layout choice.

- It bundles three layout engines. Select one with --layout=dagre, --layout=elk, or --layout=tala.
- Its orthogonal engine, TALA, was open-sourced in September 2026. Unlike DAG-based engines such as Dagre and ELK, TALA generates orthogonal layouts that resemble diagrams hand-drawn on a whiteboard.
- It is written in Go, uses MPL-2.0, and its authors disclosed limitations including layout instability due to randomness, unsuitability for DAGs, and processing time on large diagrams.

**Conclusion:** every capability you listed has open-source precedent. What's missing is the combination: a DSL, layered 3D planes, live traversal hooks, queue, stack and tree primitives, Apache-2.0, and independence from any UI framework.

---

## 3. Key concepts you will design around

**Layered (hierarchical) layout.** The classic Sugiyama pipeline runs in five steps:

1. Break cycles.
2. Assign nodes to layers.
3. Reorder nodes within each layer to minimize edge crossings.
4. Assign coordinates.
5. Route the edges.

ELK describes its layered algorithm as one that arranges as many edges as possible into one direction by placing nodes into subsequent layers. For your domain, step 1 matters a great deal: replies, retries and loops create cycles, and the engine has to pick which edges to reverse. ELK exposes a cycle-breaking strategy setting for this (for example `elk.layered.cycleBreaking.strategy`, as used in ).

**Orthogonal layout versus orthogonal edge routing.** These are different things, and the difference decides which libraries you can use.

- **True orthogonal layout** uses the "topology-shape-metrics" approach: determine the topology through planarization, determine the shape through orthogonalization, and determine the metrics through compaction. The commercial yFiles library describes the same three phases  and says it is well-suited for medium-sized sparse graphs. It produces compact drawings with no overlaps, few crossings, and few bends.
- The open implementations are out of bounds: OGDF's source code is available under the GNU General Public License (GPL v2 and v3), and yFiles is commercial.
- **The practical path** is a layered or force placement followed by orthogonal edge routing. ELK supports this directly: if orthogonal routing is selected, arbitrary port constraints are respected, thus enabling the layout of block diagrams such as actor-oriented models or circuit schematics.

**Compound graphs (your subgraphs).** Nested groups whose edges cross group boundaries are the norm in system diagrams. In ELK, setting hierarchy handling to `INCLUDE_CHILDREN` will lay out that node and all of its descendants in a single layout run, and including multiple levels of hierarchy in a single layout run may allow cross-hierarchical edges to be laid out properly. Dagre also supports compound (nested) graphs where nodes can contain other nodes, forming a hierarchy.

**Spacing, padding and scale.** Layout engines expose these under different names, so your framework should define one vocabulary and translate it per engine. In ELK, for example, `layered.spacing.nodeNodeBetweenLayers` (default 20) controls the gap between layers, while 'spacing.nodeNode' is used for the spacing between nodes within the layer itself. Padding is set per container with options like `elk.padding` . Your own options might be `nodeGap`, `rankGap`, `groupPadding`, `edgeGap` and `layerGap` (for z), all in world units with one global scale factor.

**2.5D layers.** Your "layers with separation between them" maps naturally onto z-planes:

- Each layer, such as edge, services, data or infrastructure, is a plane with its own 2D layout.
- Edges between layers become vertical risers.
- Orthogonal routing extends to "Manhattan in 3D": right-angled moves within a plane, plus straight vertical moves between planes.

This is easy to read and avoids most of the occlusion problems of free 3D layouts (section 9).

---

## 4. Third-party dependency survey

The license yardstick below is the Apache Software Foundation's third-party policy. It is not legally binding on a non-ASF project, but it is the most widely used discipline for keeping an Apache-2.0 project clean. It sorts licenses into three groups:

- **Category A** licenses may be included in Apache Software Foundation products. They are said to be "Apache-like".
- **Category B** licenses may be, under certain conditions, included.
- **Category X** licenses may NOT be included in Apache Software Foundation products.

In practice, Category A (MIT, BSD, ISC and similar) can be included in Apache projects; Category B (MPL-2.0, EPL, the SIL Open Font License) only in binary form, labeled; Category X (GPL, LGPL, AGPL, the SSPL, Creative Commons non-commercial licenses) never.

| Need | Candidate | License | Category | Recommendation |
|---|---|---|---|---|
| 3D rendering | three (0.186.x) | MIT | A | Required peer dependency; WebGL first |
| Text labels in 3D | troika-three-text | MIT | A | Optional; or HTML labels via three's CSS2D addon |
| Hierarchical layout | @dagrejs/dagre 3.1.x | MIT | A | Default adapter (optional peer) |
| Best layered + orthogonal routing | elkjs 0.12.0 | EPL-2.0 or GPL-3.0+ | B | Separate optional adapter, never bundled, runs in a worker |
| Layered + rectilinear routing | @msagl/core 1.1.24 | MIT | A | Optional adapter; slow rectilinear mode |
| Constraint layout | webcola 3.4.0 | MIT | A | Possible, but unmaintained |
| DAG layout | d3-dag | MIT | A | Light maintenance only; skip |
| Orthogonal connector routing | libavoid-js | LGPL-2.1+ | X | Exclude |
| Graphviz in WASM | @hpcc-js/wasm | Apache-2.0 wrapper; Graphviz is EPL-1.0 | B | Avoid (size, license, WASM) |
| Planar orthogonal (true topology-shape-metrics) | OGDF | GPL | X | Exclude |
| Force layout (free topologies) | d3-force-3d, ngraph | MIT, BSD-3 | A | Optional adapter |
| DSL parser | Peggy (build time) or Chevrotain | MIT, Apache-2.0 | A | Either; no runtime dependency with Peggy |

### three.js (required)

- **Release and size.** The current npm release is 0.186.1, MIT-licensed. The main build includes the WebGL and WebGPU renderers, and SVG and CSS3D renderers are also available as addons. Bundlephobia measures the whole library at 719.0 kB (minified), and 180.6 kB when compressed using GZIP, and less once tree-shaken.
- **Release churn.** Releases are named rNNN and published to npm as 0.NNN.x; in 2026 one has landed every 8–11 weeks. Upgrades break things: deprecation warnings last for ten releases.
- **Recent changes that affect packaging.** r186 removed minified builds and deprecated the CommonJS build. r185 stopped shipping `examples/fonts` in the npm package . So you must produce your own minified browser bundles, and you can't rely on fonts bundled with three.
- **WebGPU.** WebGPURenderer falls back to WebGL 2 automatically, so one codebase covers both. The catch for a visualization library: the real work is porting ShaderMaterial, RawShaderMaterial, and onBeforeCompile code to TSL, because WebGPURenderer supports none of them, on either backend. Post-processing also differs: EffectComposer and pmndrs/postprocessing don't run on WebGPURenderer. Coverage is still uneven. WebGPU shipped in Firefox, but Linux, Intel Macs, and Android don't have it in a stable release as of mid-2026.
- **Recommendation.** Default to WebGLRenderer. Avoid custom GLSL in version 1, or isolate it, so a WebGPU path using TSL is possible later.

### Text labels: troika-three-text (MIT)

It provides high quality text rendering in Three.js scenes, using signed distance fields (SDF). It parses font files directly, and all font parsing, SDF generation, and glyph layout is performed in a web worker to prevent frame drops. The license is MIT, version 0.52.5 .

The alternative is HTML labels through three's CSS2D addon. These are accessible and selectable, but don't scale well beyond a few hundred labels.

### Layout: @dagrejs/dagre (MIT), the default hierarchical engine

- It is the actively maintained continuation of the same library, ships its own TypeScript types (dropping the need for @types/dagre), and its graphlib fork has zero dependencies.
- It is small and handles compound graphs. It has no ports and no true orthogonal routing.
- It is not bug-free. For example, an open issue reports that three parallel edges between two nodes can make layout throw "Not possible to find intersection inside of the rectangle". Parallel edges between two services are common in your domain, so collapse parallel edges into one "multi-channel" edge before layout.

### Layout: elkjs (EPL-2.0), the high-quality optional engine

- Version 0.12.0 was published on Jul 17, 2026.
- It is a dual licence, not a single permissive one (EPL-2.0 or GPL-3.0-or-later).
- It is a layout engine only. Its README says it provides no rendering or styling.
- **Size is the big cost.** It is about 1.6 MB raw and about 466 KB gzipped, and you can't trim it: modular builds aren't possible with the current GWT setup.
- **The worker trap.** The bundled build only spawns a real worker with the Node web-worker shim; in a browser it silently falls back to an in-process "fake worker". The fix is to load elkjs/lib/elk-worker.min.js by URL in a real browser Worker, through elk-api's workerFactory.
- **Licensing.** EPL is category B, allowed by including only the object/binary form. The cleanest Apache-2.0 posture is the one another project documented: its npm tarball does not bundle elkjs: tsup.config.ts lists it under external ... So the npm tarball does not redistribute it, but a consumer who renders the schema diagram must install it, and they receive it under EPL-2.0.
- **Choosing between dual licenses.** ASF guidance is: state which license you are using and include only the license that you have chosen. Choose EPL-2.0. Also note that ELK itself has an LGPL piece: its documentation says it ships under EPL-2.0, which is a weak copyleft license (except ELK libavoid, which is available under LGPL, a strong copyleft license). The standard elkjs package is the EPL part. Don't pull in the libavoid piece.

### Layout: Microsoft MSAGL (MIT), an optional alternative

- @msagl/core is MIT, version 1.1.24 . Its layered layout closely follows the paper of Dot/Graphviz authors.
- It offers rectilinear (right-angled) routing, but warns: The mode is not fast, slower than "SplineBundling", and might slow down considerably even on a graph with 90 nodes.
- It is still actively developed. A recent pull request adds a "Corridor" routing mode that builds CDT on padded obstacles and routes all edges through the CDT dual graph with funnel optimization.
- Its monorepo is a useful model for your own: The @msagl/core package is the foundation with no internal dependencies. @msagl/drawing and @msagl/parser build on core. @msagl/renderer-common consolidates shared rendering logic. The two concrete renderers (@msagl/renderer-svg and @msagl/renderer-webgl) depend on all lower layers.

### Other candidates, and why they are secondary or excluded

- **WebCola (MIT)** is attractive. It claims to be much more stable in interactive applications (no "jitter"), supports alignment and grouping constraints, and may be less scalable to very large graphs. But the npm release is 3.4.0 • Published 7 years ago. If you use it, vendor it into your repo or fork it.
- **d3-dag** is in light maintenance with limited expansion to new use cases.
- **libavoid-js** is excellent for orthogonal connector routing, but its license is LGPL-2.1-or-later, which is category X. It also requires manual WebAssembly handling: build systems don't recognize .wasm file as dependency, you need to include it in build manually. Exclude it.
- **Graphviz compiled to WASM** carries two licenses: Graphviz: EPL © Graphviz. WASM Port: Apache © hpcc-js-wasm. It brings the size, CSP and license costs together. Avoid it.

### DSL parsing

- **Chevrotain** uses your license (12.0.0 ... Apache-2.0). It is important to note that Chevrotain is NOT a parser generator. It solves the same kind of problems as a parser generator, just without any code generation. Its strength is strong Error Recovery/Fault-Tolerance capabilities based on Antlr3's algorithms, which matters if you later want a live editor that tolerates half-typed input.
- **Peggy** (MIT, ) generates parser code at build time, so your runtime dependency count stays at zero.
- **Langium** is the Language Server Protocol route that LikeC4 takes. Consider it only for a later VS Code extension.

### Avoid on license grounds

GSAP's license is not OSI-approved, so don't use it for animation. Easing and tween functions are a few hundred lines of code you can write yourself.

---

## 5. Making it genuinely Apache-2.0 compliant

**Outbound license (what you ship).**

- Put the full Apache-2.0 text in `LICENSE`, a short `NOTICE` file with your copyright line, and `"license": "Apache-2.0"` in `package.json`.
- Optionally add SPDX headers to source files.
- Decide on a contribution policy. A Developer Certificate of Origin sign-off is the lightweight choice.
- The ASF rule of thumb is that the LICENSE and NOTICE files must exactly represent the contents of the distribution they reside in. Only components and resources that are actually included in a distribution have any bearing on the content of that distribution's NOTICE and LICENSE.

**Bundled versus peer dependencies.** This is the key practical consequence.

- ASF guidance is: For any bundled dependency, consider whether LICENSE and/or NOTICE need to be modified. Do not modify LICENSE or NOTICE for non-bundled dependencies. ASF release policy adds that these files MUST NOT provide information about materials which are not bundled in the package, such as separately downloaded dependencies.
- So if three, dagre and ELK are peer dependencies, your npm tarball's `LICENSE` stays plain Apache-2.0.
- Your "standalone" browser bundle, which includes three inside it, is a different artifact. Its banner and a `THIRD_PARTY_LICENSES` file must carry three's MIT notice. For MIT and BSD code, ASF practice is to add a pointer to the dependency's license within the distribution and a short note summarizing its licensing.

**Automate it.** rollup-plugin-license works with Rolldown-based tools. One project reports rollup-plugin-license 3.7.1 reports the packages the production bundle actually contains. It works with Vite 8's Rolldown bundler. Others use it to fail the build on any licence outside a permissive allowlist.

One gap to know about: Apache 2.0 license requires to bundle also any NOTICE file, if one exists in the repository, not just the LICENSE file, and the plugin was asked to add this. So for any Apache-licensed dependency you bundle, copy its NOTICE text by hand or check that the plugin now does it.

**Reusing Vizceral code.** Vizceral is Apache-2.0, so you may adapt its particle and traffic logic. Keep its copyright and NOTICE attributions, and mark the files you changed.

**CI gate.** Fail the build if any dependency in the production bundle has a category X license, or if a category B dependency appears anywhere except an optional peer.

---

## 6. Architecture and package design

### 6.1 The pipeline

Keep each stage pure and independent of the renderer, so that layout, rendering and traffic can each be swapped out.

1. **Source.** DSL text or JSON. The DSL compiles to JSON, and JSON is the single canonical format.
2. **Parse and validate.** Validate against a published JSON Schema and produce a normalized graph model: nodes, edges, ports, groups, layers, primitives and styles.
3. **Layout.** A registry of engines. Each group or layer can name its own engine. The output is a positioned scene description: rectangles, polylines and z-planes in world units. This stage runs asynchronously and preferably in a worker.
4. **Render.** A three.js renderer for 3D and 2.5D, an SVG renderer for flat 2D, and possibly Canvas2D later. All of them consume the same positioned scene.
5. **Traffic and animation engine.** Turns incoming events into particles, node-state color changes and primitive operations, on a single shared clock.
6. **Input adapters.** The imperative API, WebSocket, Server-Sent Events, polling, and async iterables, all feeding the traffic engine and structural edits.

### 6.2 The canonical JSON format (sketch)

```json
{
  "version": 1,
  "layers": [
    { "id": "edge", "z": 0 },
    { "id": "services", "z": 1 },
    { "id": "data", "z": 2 }
  ],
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

Design rules:

- Every element has a stable `id`.
- `kind` selects a registered element type, which is how custom primitives plug in.
- Layout options use your own vocabulary, which adapters translate for each engine.
- Unknown properties are kept and passed through to plugins.

### 6.3 The DSL (sketch)

```
layer edge z=0
layer services z=1
layer data z=2

service api "Orders API" @services
queue orders capacity=500 @services
service worker long-running @services
database db @data

group checkout layout=layered dir=right routing=orthogonal padding=16 {
  api -> orders : publish
  orders -> worker : consume
}
worker -> db : call
style publish color=#f59e0b dashed
```

Keep the grammar small: declarations, groups, edges with a kind, and style rules. Have the DSL compile to the JSON format and nothing else, the way LikeC4 and D2 treat their languages as front ends to a model.

### 6.4 The layout system

**Interface.** A layout engine is an object with an `id` and an async `layout(graph, options, signal)` method that returns positions, sizes and edge polylines. `signal` is an AbortSignal, so a stale layout can be cancelled when a new model arrives.

**Built-in engines (no dependencies):**

- `grid` and `manual` (pinned coordinates).
- `tree`, a tidy-tree algorithm for tree primitives and call trees.
- `layered-lite`, a compact Sugiyama for small graphs.
- Micro-layouts for stack, queue and box primitives.

**Adapter packages:** dagre, ELK (in a worker), MSAGL, and a d3-force-3d adapter for loose topologies.

**Compound handling.**

- Default mode lays out groups bottom-up: lay out the children first, size the container with padding, then lay out the parent level.
- When edges cross group boundaries heavily, a "global" mode hands the whole tree to ELK with hierarchy handling set to include children.

**Layers on z.** You choose between two strategies:

- **Independent:** each layer gets its own layout. This is fast and simple.
- **Joint:** lay out the union of all layers once, then split by layer, so nodes stay aligned across planes. Cross-layer edges become risers at port positions.

**Stability.** Live systems add and remove nodes, and users lose their bearings if the drawing reshuffles. Support pinning, incremental re-layout, and animated transitions between layouts. TALA is a cautionary example: its authors warn that layout instability due to randomness is a known trade-off.

### 6.5 Rendering

**three.js renderer.**

- Use one InstancedMesh per node kind, merged line geometry for edges, and instanced sprites for particles. Graphier's two-draw-call design is the reference.
- Offer an orthographic camera for a flat, readable "top view" and a perspective camera with OrbitControls for exploring layers.
- Layer operations: explode, collapse, isolate, and fade.

**SVG renderer.** Write your own, emitting SVG elements directly from the positioned scene. Don't use three's SVGRenderer. Its docs list some important limitations: No advanced shading, No texture support, No shadow support, and a three.js contributor notes SVGRenderer calculates absolutely everything on the CPU, there's no shaders used there. An SVG renderer of your own also gives you CSS styling and accessibility metadata for free.

**OffscreenCanvas (optional mode).**

- Browser support is now broad: OffscreenCanvas works in Chrome 69+, Edge 79+, Firefox 105+, Safari 16.4+ on macOS and iOS, Opera 64+, and Samsung Internet 10.1+.
- The catch: workers can't access the DOM. They can't look at HTML elements nor can they receive mouse events or keyboard events. You would need to forward events, as @react-three/offscreen does by capturing events on the main thread and re-dispatching them into the worker.
- Ship this as an opt-in mode in a later phase.

### 6.6 The traffic engine and hooks

This is the core value of the framework.

**A single event type, the "traversal".** Each event carries:

- `from`, `to`, and optionally `edge`.
- `kind`: one of call, reply, publish, consume, enqueue, dequeue, error or retry.
- `status`, `ts` (timestamp), `duration`, `size`, `traceId`, and free-form `attrs`.

Structural events (`node.add`, `edge.remove`, `primitive.op`) travel on the same channel, which covers your "endpoint pushes elements into the visualization" requirement.

**Align the vocabulary with OpenTelemetry**, so traces can feed the visualization directly:

- OTel sets span kind by operation: create: PRODUCER; send: PRODUCER if the context of the "Send" span is used as creation context, otherwise CLIENT; receive: CLIENT; process: CONSUMER; settle: CLIENT.
- Producers and consumers are linked rather than nested, because links are the only option to correlate producer and consumer(s) in batch scenarios as a span can only have a single parent.
- A useful insight you can visualize directly: with correct span kinds, the gap between the send span ending and the process span starting is time spent in the queue, separate from processing time.
- So an OTel adapter can turn PRODUCER and CONSUMER pairs into an enqueue animation, a dwell inside the queue node, and a dequeue animation.

**Two traffic modes.**

- **Event mode:** one particle per traversal, as in 3d-force-graph's `emitParticle`. Best for traces and debugging.
- **Rate mode:** particle density proportional to measured throughput, as in Vizceral. Best for metrics dashboards.
- Support both. At high event rates, event mode should automatically degrade into rate mode by sampling and batching, with a hard cap on live particles.

**Visual encodings.**

- Color by kind or status.
- Particle size by payload size.
- Speed by latency, normalized so a 2-second call doesn't crawl.
- Node color as an exponentially decaying heat value for request rate and error ratio.
- Queue depth bars, stack push and pop animations, and pulsing rings for long-running services.
- Loops shown as cycles or self-loop edges with circulating particles.

**Hook API.**

- `viz.traffic.emit(eventOrArray)` to push events in.
- `viz.connect(source)`, where the source is a WebSocket or Server-Sent Events URL, a polling endpoint with an interval, any async iterable, or a custom function. It returns a disconnect function.
- Lifecycle hooks: `onBeforeLayout`, `onAfterLayout`, `onTraversal`, `onFrame`, and a `colorizeNode(node, stats)` override.
- Time control: live versus replay, with play, pause, seek and speed over a buffered event log.

**Implementation note.** Start by updating particle instance matrices on the CPU each frame, which handles thousands of particles comfortably. Move interpolation onto the GPU later, using TSL so it works under both the WebGL and WebGPU renderers, because custom ShaderMaterial is a dead end on WebGPURenderer.

### 6.7 Data-structure primitives and transforms

Each primitive is a compound node with three parts:

- **A schema:** its properties.
- **A micro-layout:** how its contents are arranged.
- **Operations:** the transforms you mentioned.

Built-in operations:

- **Stack:** push, pop, peek. Frames slide on and off.
- **Queue:** enqueue, dequeue, capacity, overflow to a dead-letter queue.
- **Topic or bus:** fan-out to subscribers.
- **Tree:** insert, remove, expand, collapse, with a tidy-tree layout.
- **Box:** nesting and drill-down into a node's internal subgraph, the "go one level deeper" pattern from Vizceral.

Each operation produces an animated transition. Register new primitives with `registerPrimitive({ kind, schema, layout, render, ops })`.

### 6.8 Extension points

The full list of extension points:

- Custom node and edge kinds, with their shapes and renderers.
- Layout engines and layout post-processors, such as edge bundling or orthogonal "nudging".
- Edge routers that run separately from node placement.
- Themes and color scales.
- Input adapters.
- DSL keyword extensions that map to new kinds.
- Interaction plugins: selection, tooltips, drill-down.

Keep every extension registration additive and namespaced, so third-party plugins don't collide.

### 6.9 Embedding API

```js
import { createSystemViz } from 'sysviz';
import { threeRenderer } from 'sysviz/three';
import { parse } from 'sysviz/dsl';

const viz = createSystemViz(document.querySelector('#viz'), {
  renderer: threeRenderer({ camera: 'orthographic' }),
  layout: { engine: 'layered', routing: 'orthogonal', nodeGap: 40, layerGap: 160 }
});
await viz.load(parse(source));
viz.traffic.emit({ from: 'api', to: 'orders', kind: 'publish' });
const stop = viz.connect({ type: 'sse', url: '/events' });
// later: stop(); viz.dispose();
```

Also ship a custom element, `<system-viz src="model.json" stream="/events">`, in a separate entry point whose only side effect is registering the element. `dispose()` must free GPU resources and workers, because single-page apps mount and unmount visualizations repeatedly.

### 6.10 Package structure

**Single package or monorepo.** For tree-shaking, a single package with subpath exports and `sideEffects` set correctly works as well as many packages, and is simpler for users. You need separate packages mainly to isolate optional third-party engines, especially EPL-licensed ELK. Recommendation: one main package plus a few adapter packages, kept in a pnpm workspace. ("sysviz" is a placeholder name; check whether it's free with `npm view <name>`, and consider a scope.)

| Package | Contents | Runtime dependencies |
|---|---|---|
| sysviz | Core model, JSON Schema, validation, traffic engine, built-in layouts and primitives; subpaths `/three`, `/svg`, `/dsl`, `/element`, `/adapters` | three (optional peer, needed only for `/three`) |
| @sysviz/layout-dagre | dagre adapter | @dagrejs/dagre (peer) |
| @sysviz/layout-elk | ELK adapter plus worker bootstrap, EPL notice in its README | elkjs (peer, not bundled) |
| @sysviz/layout-msagl | MSAGL adapter | @msagl/core (peer) |
| @sysviz/adapter-otel | Maps OTel spans to traversals | none |
| apps/playground | Demo and docs site (not published) | — |

---

## 7. Build, packaging and npm best practices

**Authoring language.**

- Write plain JavaScript (ES2022 modules) with JSDoc types. Type-check it with TypeScript's `checkJs` option and generate `.d.ts` files.
- Be aware that TypeScript 7.0, shipped on July 8, 2026 as the stable native port of the compiler and language service to Go, changed how it checks JavaScript: The native compiler's JavaScript checking was reworked to behave more like TypeScript source. Some Closure-style JSDoc constructs are no longer recognized. It does support declaration emit , but the version lacks a stable programmatic API, anticipated in 7.1.
- So write JSDoc in the TypeScript-flavored style. If a build plugin depends on the compiler API, pin it to TypeScript 6 until 7.1.

**Bundler.**

- The ecosystem has consolidated on Rolldown. Vite 8 went stable on March 12, 2026, after a beta that dropped the previous December. The headline is one line: Rolldown is the default bundler, for everyone, with no opt-in. Rolldown itself hit its 1.0 stable release on May 7, 2026.
- For a library, tsdown (built on Rolldown) is the natural choice:
  - It produces ESM output by default.
  - Formats can be esm, cjs, iife, or umd.
  - It analyzes your entry points and output files, then writes the exports field in your package.json automatically.
  - It integrates with publint and attw to catch publishing mistakes before they reach npm.
  - It externalizes everything in dependencies and peerDependencies automatically .
- Its predecessor tsup is no longer a good bet. One reviewer notes the project isn't actively maintained.
- Check tsdown's Node requirement: ^22.18.0, ^24.11.0, or >=26.0.0.

**Artifacts to ship.**

1. Unminified, unbundled ES modules (one file per source module) with source maps, for bundlers. This gives the best tree-shaking.
2. A browser ES module bundle in minified and unminified form, with `three` left as a bare import for users with import maps.
3. A standalone IIFE in minified and unminified form, exposing a `SysViz` global with three bundled in. This is the only artifact that needs extra license notices.

Skip CommonJS. This is a browser library, and three itself is deprecating its CommonJS build. Note that a CDN can't tree-shake for users: tree-shaking is a build-time optimization. If you're using a static CDN instead of a build tool, there is no "build time" and no way to do tree-shaking. That is why the standalone bundles should leave out the optional engines.

**package.json essentials.**

- `"type": "module"`.
- An `exports` map with `types` listed first in each condition.
- `"sideEffects": ["./dist/element/define.js"]`, so only the custom-element registration file is marked as having side effects.
- `"files": ["dist", "LICENSE", "NOTICE"]`.
- `unpkg` and `jsdelivr` fields pointing at the minified IIFE.
- `"license": "Apache-2.0"`, and a `repository` field (provenance needs it).
- `three` as a peer dependency with a bounded range (for example 0.184 to below 0.190), marked optional for users who only want SVG.
- A CI matrix that tests against the oldest and newest supported three versions, given the 8–11 week release cadence.

**Quality tooling.**

- Vitest for model, layout and traffic logic.
- Playwright screenshot tests for WebGL and SVG output.
- size-limit budgets: a target is the core under about 40 KB gzipped, excluding three.
- publint and attw.
- ESLint, Changesets for semantic versioning and changelogs, and TypeDoc.

**Publishing in 2026.** The security regime has changed a lot.

- npm classic tokens are permanently revoked. All npm classic tokens have stopped working. They cannot be recovered.
- Granular access tokens are scoped to specific packages or organisations, expire in a maximum of 90 days, and require 2FA by default.
- Use trusted publishing (OIDC). Supported CI providers are GitHub Actions, GitLab CI, and CircleCI, the last one added on April 6, 2026.
- One bootstrap wrinkle: the package must already exist on the registry before a trusted publisher can be attached, so every migration starts with one last old-style publish. Provenance is then automatic, and the explicit --provenance flag is redundant once trusted publishing is in play.
- Coming next: 2FA-bypass tokens will also lose direct publish. Their publishing surface will reduce to reading private packages and staging a publish, which a maintainer approves with 2FA. We are targeting January 2027 for this update. As a bridge, since September 18, 2026 a stage-only token can submit a package version for review with npm stage publish, but npm refuses a direct npm publish with that token.
- Also, under npm 12, lifecycle scripts, preinstall, install, postinstall, and implicit node-gyp builds, no longer run unless explicitly allowed. Never rely on postinstall, for example to copy worker or WASM assets.

---

## 8. Execution models, including WebAssembly

**Recommended model.**

- Rendering and the traffic clock run on the main thread with requestAnimationFrame.
- Layout runs in a Web Worker behind a promise-based interface, which ELK requires anyway.
- Parsing can run on either thread.
- Event ingestion runs on the main thread and is batched each frame.
- An OffscreenCanvas mode, with the renderer itself in a worker, is an advanced opt-in.

**What WebAssembly would and wouldn't buy you.**

- The evidence is mixed.
  - A rigorous study found WebAssembly does run faster than JavaScript (on average 1.3× faster across SPEC CPU), but runs on average 1.55× slower in Chrome and 1.45× slower in Firefox than native code.
  - Another study found WebAssembly uses significantly more memory than its JavaScript counterparts, and that results vary by environment. In one case, WebAssembly was 11.71x faster than JavaScript on Firefox but only marginally faster (1.67x) on Chrome.
- Crossing between JavaScript and WebAssembly costs real time: passing numbers is cheap; passing strings and objects means copying and encoding into linear memory. Code that calls Wasm thousands of times per frame with small payloads often ends up slower than plain JavaScript.
- A practical rule from the same source: compare with a warmed-up typed-array implementation in JS. If the gain is under roughly 2x, question whether the added toolchain is worth it.

**Applied to your workload:**

- Rendering is GPU-bound and three.js is JavaScript.
- Particle animation is cheap per frame, and can move onto the GPU.
- Layout is the only CPU-heavy stage, and it runs occasionally, off the main thread.
- So WebAssembly has little to accelerate.

**It also has costs.**

- **Content-Security-Policy.** Sites must allow WebAssembly compilation. CSP Level 3 defines `'wasm-unsafe-eval'`, which only permits WebAssembly and does not affect JavaScript. It is supported in all major browsers (Chrome 97+, Firefox 102+, Safari 16+), but strict enterprise sites may still refuse it. A workaround keeps the main page strict and gives only a worker a relaxed policy, because dedicated workers can have their own CSP.
- **Asset handling.** WebAssembly files must be copied and loaded asynchronously, and bundlers don't handle them automatically.
- **License baggage.** The available WebAssembly layout engines are libavoid (LGPL), Graphviz (EPL) and OGDF (GPL). Even the Rust port of ELK is Eclipse Public License 2.0 (EPL-2.0).

**Verdict.** Don't use WebAssembly in the core. Keep the layout interface asynchronous and serializable, so a WebAssembly engine can be added later as an optional adapter if profiling ever justifies one.

---

## 9. Where experts disagree, and what that means for your design

**Does 3D help people read graphs?**

- **Evidence against:** a 2024 evaluation summarizes that a key issue with 3D graph layouts is that interaction is required in order to benefit from the information encoded in the third dimension. User studies that focus on the comparison of 2D and 3D graph drawings find only small differences regarding user response times and error rates. An early evaluation of 3D Cone Trees found users take longer to complete hierarchical navigation tasks, largely due to the problem of occlusion. A 2025 study adds that the direction of occlusion matters: when a node appears in front of an edge, it can falsely imply a connection where none exists.
- **Evidence for:** For path length tasks, the users' error rate was much lower for 3D drawings when using motion and/or stereoscopic depth cues. A viewpoint study found 3D node-link diagrams can contain many viewpoints that yield 2D visualizations that are of higher quality than those created by directly using 2D node-link diagrams.
- **Design consequences:**
  - Default to the 2.5D layered model with an orthographic "read" view.
  - Make free 3D an exploration mode, not the default.
  - Render nodes over edges carefully to avoid false connections.
  - Offer automatic best-viewpoint camera presets.

**True orthogonal layout versus layered layout with orthogonal routing.**

- Research suggests human-like orthogonal layouts are better. The HOLA algorithm outperformed yFiles almost universally in a user study with 89 participants. But HOLA's library is LGPL, and the high-quality open implementations are GPL.
- TALA shows another route, at the cost of stability and fitness for directed acyclic graphs.
- **Consequence:** ship layered layout plus orthogonal routing now, using ELK or your own router. Keep "orthogonal placement" as a pluggable research track. A future WebAssembly or JavaScript port of an MPL-licensed engine like TALA would need careful license labeling as category B.

**ELK versus dagre.** ELK gives better quality, ports, orthogonal routing and cross-hierarchy edges. Dagre is small, MIT and simple. Expect users to want ELK's output but not its roughly 466 KB size or its EPL license. That tension is exactly why ELK should be an adapter.

**Rate mode versus event mode.** Teams monitoring production want rate-based flows (Vizceral's style). Teams debugging want individual traces. Supporting both with automatic degradation is a differentiator.

**WebGPU now or later.** It is attractive for GPU particle work, but platform gaps remain (Linux, Intel Macs and Android on Firefox) and custom shaders must be rewritten in TSL. Plan for it, but don't depend on it in version 1.

---

## 10. A practical roadmap, starting with the local repo

**Phase 0: repository scaffold (about a week).**

```
mkdir sysviz && cd sysviz && git init
pnpm init
mkdir -p packages/sysviz/src packages/layout-dagre/src packages/layout-elk/src apps/playground
```

- Add a pnpm workspace file and tsdown configs per package.
- Set up Vitest, Playwright, Changesets, ESLint and size-limit.
- Add LICENSE (full Apache-2.0 text), NOTICE, CONTRIBUTING (with DCO), SECURITY and CODE_OF_CONDUCT.
- Set up GitHub Actions for lint, test and build, plus the license allowlist check.
- Do one manual publish of a 0.0.0 placeholder, then attach the trusted publisher.

**Phase 1: minimum viable product.**

- JSON Schema and the graph model.
- Built-in layered-lite layout and the dagre adapter.
- three.js renderer with instanced nodes, line edges and labels.
- `traffic.emit` with particles and node heat coloring.
- A demo: an API publishing to a queue, a worker consuming it, and a database.

**Phase 2: language and structure.**

- The DSL parser.
- Layers on z-planes with explode and collapse.
- Groups with padding.
- Stack, queue and tree primitives with animated operations.
- The SVG renderer.

**Phase 3: scale and integration.**

- The ELK adapter in a real worker, with orthogonal routing and ports.
- WebSocket, Server-Sent Events and polling adapters.
- The OpenTelemetry adapter (PRODUCER and CONSUMER spans mapped to queue dwell).
- Replay, and automatic degradation from event mode to rate mode.

**Phase 4: polish.**

- The custom element and themes.
- Accessibility: an SVG mode with titles, keyboard navigation, and a text summary of the graph.
- Performance targets (for example 2,000 nodes and 10,000 live particles at 60 frames per second on a mid-range laptop; this is a goal to measure, not a benchmark result).
- The documentation site, and optional OffscreenCanvas and WebGPU modes.

---

## Open questions

1. What do "stack boxes" and "internal" mean? I assumed stacked frames or containers, and drill-down into a node's internal subgraph.
2. Is "orthogonal" a node-placement style (whiteboard-like, as in TALA) or right-angled edge routing? The second is cheap. The first is a research-grade problem with license constraints.
3. What scale do you expect: maximum nodes, edges, and traversal events per second? This decides whether GPU particles and OffscreenCanvas are needed in version 1.
4. Is an optional EPL-2.0 peer dependency (ELK) acceptable under your definition of "Apache 2.0 compliant", or must every optional adapter be category A?
5. Do you need headless or server-side output (for example SVG export from Node for documentation pipelines)? That favors the SVG renderer and a DOM-free core.
6. Which browsers do you need to support, and are there any locked-down enterprise environments? This affects WebGPU, OffscreenCanvas and any future WebAssembly.
7. Should the DSL get an editor experience (syntax highlighting, error recovery, a VS Code extension)? That favors Chevrotain or Langium over Peggy.
8. What will the package be called, and under which npm scope?

## Sources

1. Netflix Vizceral README (GitHub) — https://github.com/Netflix/vizceral/blob/master/README.md
2. vizceral on npm — https://www.npmjs.com/package/vizceral
3. vizceral on npm.io (dependency health) — https://npm.io/package/vizceral
4. Vistio (GitHub) — https://github.com/nmnellis/vistio
5. 3d-force-graph (GitHub) — https://github.com/vasturiano/3d-force-graph
6. 3d-force-graph README on unpkg — https://app.unpkg.com/3d-force-graph@1.77.0/files/README.md
7. 3d-force-graph emit-particles example — https://github.com/vasturiano/3d-force-graph/blob/master/example/emit-particles/index.html
8. Reagraph CLAUDE.md (architecture notes) — https://github.com/reaviz/reagraph/blob/master/CLAUDE.md
9. Graphier (GitHub) — https://github.com/CocoRoF/graphier
10. LikeC4 (GitHub) — https://github.com/likec4/likec4
11. LikeC4 overview (OpenApps) — https://openapps.pro/apps/likec4
12. LikeC4: agentic architecture-as-code (Monfort) — https://www.monfort.pro/en/blog/architecture-as-code-agentic-likec4/
13. D2 (GitHub) — https://github.com/d2lang/d2
14. TALA open-sourced under MPL-2.0 (BigGo) — https://finance.biggo.com/news/b8c0ec39-b7f9-4928-a168-bb27e913fcf5
15. TALA open-sourced (BedrockNews) — https://bedrocknews.com/article/hackernews/49604150
16. yFiles orthogonal layout docs — https://docs.yworks.com/yfiles-html/dguide/layout/orthogonal_layout.html
17. Hegemann and Wolff, A Simple Pipeline for Orthogonal Graph Drawing (arXiv) — https://arxiv.org/pdf/2309.01671
18. OGDF chapter, Handbook of Graph Drawing — https://cs.brown.edu/people/rtamassi/gdhandbook/chapters/ogdf.pdf
19. Spönemann, Graph Layout Support for Model-Driven Engineering — https://d-nb.info/1069290076/34
20. three on npm — https://www.npmjs.com/package/three
21. What's New in Three.js 2026 (Utsubo) — https://www.utsubo.com/blog/threejs-2026-what-changed
22. WebGPU + Three.js Migration Guide 2026 (Utsubo) — https://www.utsubo.com/blog/webgpu-threejs-migration-guide
23. Three.js WebGL to WebGPU migration (BuildMVPFast) — https://www.buildmvpfast.com/blog/threejs-webgl-to-webgpu-renderer-migration-2026
24. three on Bundlephobia — https://bundlephobia.com/package/three
25. Three.js tree shaking thread (three.js forum) — https://discourse.threejs.org/t/three-js-tree-shaking/76728
26. SVGRenderer documentation mirror — https://expelledboy.github.io/threejs-manual-generator/
27. Will TSL work with SVGRenderer? (three.js forum) — https://discourse.threejs.org/t/will-tsl-work-with-svgrenderer/66543
28. Three.js OffscreenCanvas manual — https://threejs.org/manual/en/offscreencanvas.html
29. OffscreenCanvas browser support (TestMu) — https://www.testmuai.com/learning-hub/offscreencanvas-browser-support/
30. @react-three/offscreen overview (DeepWiki) — https://deepwiki.com/pmndrs/react-three-offscreen
31. troika-three-text on npm — https://www.npmjs.com/package/troika-three-text
32. troika-three-text on jsDelivr — https://www.jsdelivr.com/package/npm/troika-three-text
33. Dagre migration PR (nestjs-graph-studio) — https://github.com/Isqanderm/nestjs-graph-studio/pull/48
34. dagrejs/dagre issues — https://github.com/dagrejs/dagre/issues
35. Dagre overview (DeepWiki) — https://deepwiki.com/dagrejs/dagre
36. d3-dag overview (open-awesome) — https://open-awesome.com/projects/d3-dag
37. elkjs on awesomedataviz — https://awesomedataviz.com/tools/elkjs/
38. elkjs analysis (Hysen Labs) — https://hysenlabs.com/projects/kieler-elkjs
39. Decide and settle elkjs (EPL-2.0) in an MIT distribution (libredb issue) — https://github.com/libredb/libredb-studio/issues/1292
40. Lazy-load elkjs (zombie-mermaid issue) — https://github.com/dfadler/zombie-mermaid/issues/1370
41. Run ELK in a real Web Worker (datagraph issue) — https://github.com/defsquare/datagraph/issues/2
42. ELK Layered reference — https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-layered.html
43. ELK Hierarchy Handling option — https://eclipse.dev/elk/reference/options/org-eclipse-elk-hierarchyHandling.html
44. ELK Node Node Between Layers Spacing option — https://eclipse.dev/elk/reference/options/org-eclipse-elk-layered-spacing-nodeNodeBetweenLayers.html
45. elkjs issue 293 (padding example) — https://github.com/kieler/elkjs/issues/293
46. xyflow discussion 4248 (ELK options example) — https://github.com/xyflow/xyflow/discussions/4248
47. The Eclipse Layout Kernel (arXiv) — https://arxiv.org/pdf/2311.00533
48. elk-rs (GitHub) — https://github.com/openedges/elk-rs
49. @msagl/core on npm — https://www.npmjs.com/package/@msagl/core
50. API of @msagl/core — https://microsoft.github.io/msagljs/docs/api/
51. MSAGL-JS overview (DeepWiki) — https://deepwiki.com/microsoft/msagljs
52. msagljs PR 141, sleeve and corridor routing — https://github.com/microsoft/msagljs/pull/141
53. libavoid-js on npm — https://www.npmjs.com/package/libavoid-js
54. sprotty-routing-libavoid (GitHub) — https://github.com/Aksem/sprotty-routing-libavoid
55. WebCola on npm.io — https://npm.io/package/webcola
56. cola.js homepage — https://ialab.it.monash.edu/webcola/
57. graphviz-wasm on npm.io — https://npm.io/package/graphviz-wasm
58. chevrotain on npm — https://www.npmjs.com/package/chevrotain
59. Chevrotain alternatives (LibHunt) — https://nodejs.libhunt.com/chevrotain-alternatives
60. Chevrotain README mirror — https://github.com/benjie/chevrotain
61. chevrotain vs peggy (npm-compare) — https://npm-compare.com/chevrotain,jison,nearley,peggy
62. ASF 3rd Party License Policy — https://www.apache.org/legal/resolved.html
63. ASF 3rd Party License Policy (mirror with Category B detail) — https://www-us.apache.org/legal/resolved.html
64. License Compatibility (Open {re}Source) — https://openresource.dev/guide/licensing/license-compatibility/
65. Assembling LICENSE and NOTICE files (Apache Infrastructure) — https://infra.apache.org/licensing-howto.html
66. ASF Release Policy — https://www.apache.org/legal/release-policy.html
67. rollup-plugin-license NOTICE issue 1683 — https://github.com/mjeanroy/rollup-plugin-license/issues/1683
68. Third-party notices with rollup-plugin-license (astral-index PR) — https://github.com/shra-ja/astral-index/pull/106
69. Third-party licence notices (plumix issue) — https://github.com/withplumix/plumix/issues/3033
70. OpenTelemetry semantic conventions for messaging spans — https://opentelemetry.io/docs/specs/semconv/messaging/messaging-spans/
71. OpenTelemetry Trace Quality Checklist (Luca Berton) — https://lucaberton.com/blog/opentelemetry-trace-quality-checklist/
72. npm classic token removal discussion (GitHub Community) — https://github.com/orgs/community/discussions/179562
73. npm Classic Tokens Revoked: Migration Reality Check (Safeguard) — https://safeguard.sh/resources/blog/npm-classic-tokens-revoked-migration-reality-check
74. Tokenless npm publishing playbook (bex.co) — https://bex.co/blog/2026/09/10/npm-trusted-publishing-oidc-tokenless-pipeline
75. Restricting npm bypass-2FA granular access tokens (GitHub Changelog) — https://github.blog/changelog/2026-07-31-restricting-npm-bypass-2fa-granular-access-tokens/
76. npm Stage-Only Tokens (Safeguard) — https://safeguard.sh/resources/blog/npm-stage-only-tokens-dist-tag-oidc
77. npm 12 turns off install scripts (Start With Identity) — https://startwithidentity.com/blog/2026-07-10-npm-12-disables-install-scripts-by-default-to-reduce-supply-chain-risk/
78. tsdown: How It Works — https://tsdown.dev/guide/how-it-works
79. tsdown releases — https://github.com/rolldown/tsdown/releases
80. The JavaScript Ecosystem: What to watch in 2026 (Madeline Miller) — https://madelinemiller.dev/blog/2025-javascript-ecosystem/
81. What Rolldown in Vite 8 actually changes (BuildMVPFast) — https://www.buildmvpfast.com/blog/rolldown-vite-8-rust-bundler-2026
82. TypeScript 7 native Go port: what to do (ARG Software) — https://arg.software/blog/typescript-7-rewritten-in-go/
83. Microsoft Releases TypeScript 7.0 (InfoQ) — https://www.infoq.com/news/2026/08/typescript-7-released/
84. Not So Fast: Analyzing the Performance of WebAssembly vs. Native Code (ar5iv) — https://ar5iv.arxiv.org/html/1901.09056
85. Understanding the Performance of WebAssembly Applications (IMC 2021) — https://weihang-wang.github.io/papers/imc21.pdf
86. WebAssembly in 2026: Performance, Use Cases, and Limits (Arvucore) — https://arvucore.com/en/blog/webassembly-native-level-web-performance/
87. Content Security Policy Level 3 (W3C) — https://www.w3.org/TR/CSP3/
88. Support wasm-unsafe-eval in MCP Apps (GitHub issue) — https://github.com/modelcontextprotocol/ext-apps/issues/605
89. Compile Error (unsafe-eval), PlayCanvas forum — https://forum.playcanvas.com/t/compile-error-unsafe-eval/40858
90. An Experimental Evaluation of Viewpoint-Based 3D Graph Drawing (Computer Graphics Forum, 2024) — https://onlinelibrary.wiley.com/doi/10.1111/cgf.15077
91. Stereoscopic Highlighting: 2D Graph Visualization on Stereo Displays — https://sites.cs.ucsb.edu/~holl/pubs/Alper-2011-Infovis.pdf
92. Visualizing Graphs in Three Dimensions (ResearchGate) — https://www.researchgate.net/publication/220244926_Visualizing_Graphs_in_Three_Dimensions
93. Show Me Your Best Side: User-Preferred Perspectives for 3D Graph Drawings (arXiv) — https://arxiv.org/pdf/2506.09212
