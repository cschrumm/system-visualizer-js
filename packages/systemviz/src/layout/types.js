// SPDX-License-Identifier: Apache-2.0

/**
 * Shared layout types. Every engine (built-in or adapter) speaks this vocabulary;
 * adapters translate it to the engine's own option names.
 *
 * Coordinates: `x`/`y` are always the **center** of a rectangle, `y` grows
 * downwards (screen space), `z` is the elevation of a layer plane.
 */

/**
 * @typedef {object} LayoutNode
 * @property {string} id
 * @property {number} width
 * @property {number} height
 * @property {number} [x]  pinned center (honoured by the manual engine and by `pinned`)
 * @property {number} [y]
 * @property {boolean} [pinned]
 * @property {number} [weight]
 * @property {import('../model/normalize.js').PortModel[]} [ports]
 * @property {any} [data]  the model element behind this node (node or collapsed group)
 */

/**
 * @typedef {object} LayoutEdge
 * @property {string} id
 * @property {string} from
 * @property {string} to
 * @property {number} [weight]
 * @property {string} [fromPort]
 * @property {string} [toPort]
 * @property {any} [data]
 */

/**
 * @typedef {{ nodes: LayoutNode[], edges: LayoutEdge[] }} LayoutGraph
 */

/**
 * Layout vocabulary shared by all engines. World units; `scale` multiplies everything at the end.
 *
 * @typedef {object} LayoutOptions
 * @property {string} engine         registered engine id (layered, tree, grid, force, manual, ...)
 * @property {'DOWN'|'RIGHT'|'UP'|'LEFT'} direction
 * @property {'orthogonal'|'straight'|'polyline'} routing
 * @property {'independent'|'joint'} strategy  `joint` (default) lays the union of all layers out once and splits by z so nodes stay aligned across planes; `independent` lays every layer out on its own, centred on the origin
 * @property {number} nodeGap     gap between nodes in the same rank / row
 * @property {number} rankGap     gap between ranks / rows
 * @property {number} edgeGap     gap between parallel edge segments
 * @property {number} padding     inner padding of groups and layers
 * @property {number} layerGap    vertical distance between layer planes (z)
 * @property {number} scale       global multiplier applied to the final scene
 * @property {number} [headerHeight]  space reserved for a group label
 * @property {number} [seed]      deterministic seed for randomised engines
 * @property {number} [columns]   grid engine
 * @property {number} [iterations]  force / ordering iterations
 * @property {boolean} [compact]  layered: pull nodes towards their successors
 * @property {Record<string, any>} [engineOptions]  passed through to adapters untouched
 */

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Rect  center-based rectangle
 */

/**
 * @typedef {object} LayoutResult
 * @property {Map<string, Rect>} nodes
 * @property {Map<string, { points: { x: number, y: number }[] }>} [edges]  optional bend points produced by the engine (excluding end points)
 * @property {number} width
 * @property {number} height
 * @property {Map<string, number>} [ranks]  rank index per node for layered / tree engines
 * @property {{ start: number, end: number }[]} [rankBands]  extent of each rank along the main axis (after direction transform)
 * @property {Record<string, any>} [meta]
 */

/**
 * A layout engine. `layout` may be synchronous or return a promise (workers, WASM, adapters).
 * `signal` is aborted when a newer layout supersedes this one.
 *
 * @typedef {object} LayoutEngine
 * @property {string} id
 * @property {(graph: LayoutGraph, options: LayoutOptions, signal?: AbortSignal) => Promise<LayoutResult> | LayoutResult} layout
 * @property {string[]} [capabilities]  e.g. ['ranks', 'ports', 'orthogonal']
 */

/**
 * @typedef {object} RouteRequest
 * @property {Rect & { id: string }} from
 * @property {Rect & { id: string }} to
 * @property {import('../model/normalize.js').PortModel} [fromPort]
 * @property {import('../model/normalize.js').PortModel} [toPort]
 * @property {{ x: number, y: number }[]} [via]  bend hints from the engine (absolute coordinates)
 * @property {LayoutOptions} options
 * @property {number} [fromRank]
 * @property {number} [toRank]
 * @property {{ start: number, end: number }[]} [rankBands]
 * @property {number} [index]  index among parallel edges between the same pair
 * @property {number} [count]  number of parallel edges between the same pair
 * @property {boolean} [selfLoop]
 */

/**
 * An edge router turns a route request into a 2D polyline (first point leaves
 * `from`, last point enters `to`).
 *
 * @typedef {object} Router
 * @property {string} id
 * @property {(req: RouteRequest) => { x: number, y: number }[]} route
 */

/**
 * Runs after routing and may mutate or replace the positioned scene (edge
 * bundling, nudging, custom alignment ...).
 *
 * @typedef {object} PostProcessor
 * @property {string} id
 * @property {(scene: import('./scene.js').PositionedScene, ctx: { graph: any, options: LayoutOptions, registry: any }) => import('./scene.js').PositionedScene | void} process
 */

/**
 * Micro layout of a primitive: computes the node size and the positions of
 * its items (frames, slots, tree nodes) relative to the node center.
 *
 * @typedef {(node: import('../model/normalize.js').NodeModel, ctx: { kind: import('../registry.js').KindDefinition, options: LayoutOptions, registry: import('../registry.js').Registry }) => { width: number, height: number, depth?: number, items?: import('./scene.js').PositionedItem[], meta?: Record<string, any> }} MicroLayout
 */

export {};
