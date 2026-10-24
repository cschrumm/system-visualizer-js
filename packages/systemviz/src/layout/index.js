// SPDX-License-Identifier: Apache-2.0
import { emptyScene, indexScene } from './scene.js';
import { resolveNodeStyle, resolveEdgeStyle } from './style.js';
import { Polyline } from '../util/math.js';
import { layeredEngine } from './engines/layered.js';
import { treeEngine } from './engines/tree.js';
import { gridEngine, manualEngine, forceEngine } from './engines/simple.js';
import { orthogonalRouter } from './routing/orthogonal.js';
import { straightRouter, polylineRouter } from './routing/straight.js';
import { stackMicroLayout, queueMicroLayout } from './micro/index.js';

export { layeredEngine, treeEngine, gridEngine, manualEngine, forceEngine, orthogonalRouter, straightRouter, polylineRouter };
export { layeredLayout } from './engines/layered.js';
export { treeLayout } from './engines/tree.js';
export { gridLayout, manualLayout, forceLayout } from './engines/simple.js';
export { routeOrthogonal, routeGeneric } from './routing/orthogonal.js';
export { emptyScene, indexScene, boundsInfo } from './scene.js';
export { resolveNodeStyle, resolveEdgeStyle } from './style.js';
export * from './micro/index.js';

/**
 * @typedef {import('./types.js').LayoutOptions} LayoutOptions
 * @typedef {import('./types.js').LayoutResult} LayoutResult
 * @typedef {import('./types.js').LayoutGraph} LayoutGraph
 * @typedef {import('./scene.js').PositionedScene} PositionedScene
 * @typedef {import('./scene.js').PositionedNode} PositionedNode
 * @typedef {import('./scene.js').PositionedGroup} PositionedGroup
 * @typedef {import('./scene.js').PositionedEdge} PositionedEdge
 * @typedef {import('../model/graph.js').SystemGraph} SystemGraph
 * @typedef {import('../registry.js').Registry} Registry
 * @typedef {import('../theme.js').Theme} Theme
 */

/** Built-in engines, registered by {@link installBuiltinLayouts}. */
export const builtinEngines = [layeredEngine, treeEngine, gridEngine, manualEngine, forceEngine];
/** Built-in routers. */
export const builtinRouters = [orthogonalRouter, straightRouter, polylineRouter];

/**
 * Register the built-in engines and routers on a registry (idempotent).
 * @param {Registry} registry
 */
export function installBuiltinLayouts(registry) {
  for (const e of builtinEngines) if (!registry.layouts.has(e.id)) registry.registerLayout(e);
  for (const r of builtinRouters) if (!registry.routers.has(r.id)) registry.registerRouter(r);
  return registry;
}

/** @type {LayoutOptions} */
export const DEFAULT_LAYOUT_OPTIONS = {
  engine: 'layered',
  direction: 'DOWN',
  routing: 'orthogonal',
  strategy: 'joint',
  nodeGap: 40,
  rankGap: 70,
  edgeGap: 12,
  padding: 24,
  layerGap: 160,
  scale: 1,
  headerHeight: 22,
  iterations: 12,
};

/**
 * Merge layout option layers (later wins) and normalize values.
 * @param {...(Partial<LayoutOptions> | Record<string, any> | undefined)} layers
 * @returns {LayoutOptions}
 */
export function resolveLayoutOptions(...layers) {
  /** @type {any} */
  const out = { ...DEFAULT_LAYOUT_OPTIONS };
  for (const l of layers) {
    if (!l) continue;
    for (const [k, v] of Object.entries(l)) if (v !== undefined) out[k] = v;
  }
  out.direction = String(out.direction ?? 'DOWN').toUpperCase();
  if (out.dir) {
    out.direction = String(out.dir).toUpperCase();
    delete out.dir;
  }
  return out;
}

/**
 * Size of a node: explicit dimensions, else the kind's micro layout, else kind defaults.
 * @param {import('../model/normalize.js').NodeModel} node
 * @param {Registry} registry
 * @param {LayoutOptions} options
 */
export function computeNodeSize(node, registry, options) {
  const kind = registry.getKind(node.kind);
  if (kind.layout) {
    const r = kind.layout(node, { kind, options, registry });
    return { width: node.width ?? r.width, height: node.height ?? r.height, depth: node.depth ?? r.depth ?? kind.depth ?? 24, items: r.items ?? [], meta: r.meta ?? {} };
  }
  return { width: node.width ?? kind.width ?? 110, height: node.height ?? kind.height ?? 48, depth: node.depth ?? kind.depth ?? 24, items: /** @type {import('./scene.js').PositionedItem[]} */ ([]), meta: {} };
}

/**
 * @typedef {object} LayoutContext
 * @property {Registry} registry
 * @property {Theme} theme
 * @property {Partial<LayoutOptions>} [options]
 * @property {AbortSignal} [signal]
 * @property {number} [revision]
 */

/**
 * Run the whole pipeline: sizes, compound bottom-up layout, layer stacking,
 * edge routing, post-processing. Returns a renderer-independent scene.
 *
 * @param {SystemGraph} graph
 * @param {LayoutContext} ctx
 * @returns {Promise<PositionedScene>}
 */
export async function runLayout(graph, ctx) {
  const { registry, theme, signal } = ctx;
  installBuiltinLayouts(registry);
  const opts = resolveLayoutOptions(graph.layout, ctx.options);
  const checkAbort = () => {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMExceptionCompat('Layout aborted', 'AbortError');
  };

  const layers = graph.sortedLayers();
  const layerIndex = new Map(layers.map((l, i) => [l.id, i]));
  /** @param {string} layerId */
  const elevation = (layerId) => (graph.layers.get(layerId)?.z ?? layerIndex.get(layerId) ?? 0) * opts.layerGap;

  /** @type {Map<string, { rel: { x: number, y: number }, width: number, height: number, depth: number, items: any[], meta: any }>} */
  const placed = new Map();
  /** @type {Map<string, { result: LayoutResult, options: LayoutOptions, origin: { x: number, y: number } }>} */
  const containers = new Map();

  /** @param {string} id */
  const parentOf = (id) => graph.element(id)?.parent ?? null;

  /**
   * Nearest ancestor-or-self of `id` that is a direct child of container `c`.
   * @param {string | null} c
   * @param {string} id
   */
  const memberUnder = (c, id) => {
    let cur = graph.visibleId(id);
    while (parentOf(cur) !== c) {
      const p = parentOf(cur);
      if (p == null) return null;
      cur = p;
    }
    return cur;
  };

  /**
   * Lay out the members of one container (relative coordinates).
   * @param {string | null} containerId
   * @param {string[]} memberIds
   * @param {LayoutOptions} inherited
   * @param {string} key
   */
  const layoutContainer = async (containerId, memberIds, inherited, key) => {
    checkAbort();
    const group = containerId ? graph.groups.get(containerId) : undefined;
    const options = resolveLayoutOptions(inherited, group?.layout);
    /** @type {LayoutGraph} */
    const lg = { nodes: [], edges: [] };
    for (const id of memberIds) {
      const node = graph.nodes.get(id);
      if (node) {
        const size = computeNodeSize(node, registry, options);
        placed.set(id, { rel: { x: 0, y: 0 }, ...size });
        lg.nodes.push({ id, width: size.width, height: size.height, x: node.x, y: node.y, pinned: node.pinned, ports: node.ports, weight: /** @type {any} */ (node).weight, data: node });
        continue;
      }
      const g = graph.groups.get(id);
      if (!g) continue;
      if (g.collapsed || g.children.length === 0) {
        const kind = registry.getKind(g.kind === 'group' ? 'box' : g.kind);
        const width = g.width ?? kind.width ?? 130;
        const height = g.height ?? kind.height ?? 56;
        placed.set(id, { rel: { x: 0, y: 0 }, width, height, depth: kind.depth ?? 24, items: [], meta: {} });
        lg.nodes.push({ id, width, height, data: g });
      } else {
        const inner = await layoutContainer(id, g.children.filter((c) => graph.has(c)), options, id);
        const header = g.label ? (options.headerHeight ?? 22) : 0;
        const width = inner.width + options.padding * 2;
        const height = inner.height + options.padding * 2 + header;
        placed.set(id, { rel: { x: 0, y: 0 }, width, height, depth: 8, items: [], meta: { header } });
        lg.nodes.push({ id, width, height, data: g });
      }
    }
    const memberSet = new Set(memberIds);
    for (const e of graph.edges.values()) {
      const a = memberUnder(containerId, e.from);
      const b = memberUnder(containerId, e.to);
      if (!a || !b || a === b || !memberSet.has(a) || !memberSet.has(b)) continue;
      lg.edges.push({ id: e.id, from: a, to: b, weight: e.weight, fromPort: a === e.from ? e.fromPort : undefined, toPort: b === e.to ? e.toPort : undefined, data: e });
    }
    const engine = registry.getLayout(options.engine);
    const result = await engine.layout(lg, options, signal);
    checkAbort();
    for (const id of memberIds) {
      const r = result.nodes.get(id);
      const p = placed.get(id);
      if (r && p) p.rel = { x: r.x, y: r.y };
    }
    containers.set(key, { result, options, origin: { x: 0, y: 0 } });
    return { width: result.width, height: result.height };
  };

  // ---- top level: per layer or joint
  const root = graph.childrenOf(null);
  const topIds = [...root.nodes.map((n) => n.id), ...root.groups.map((g) => g.id)];
  /** @type {Map<string, { ids: string[], key: string }>} */
  const rootSets = new Map();
  if (opts.strategy === 'joint') {
    rootSets.set('__root', { ids: topIds, key: '__root' });
  } else {
    for (const id of topIds) {
      const layerId = graph.layerOf(id)?.id ?? layers[0].id;
      const key = `__root:${layerId}`;
      if (!rootSets.has(key)) rootSets.set(key, { ids: [], key });
      /** @type {any} */ (rootSets.get(key)).ids.push(id);
    }
  }
  /** @type {Map<string, string>} member id -> container key */
  const containerKeyOf = new Map();
  for (const { ids, key } of rootSets.values()) {
    const size = await layoutContainer(null, ids, opts, key);
    const c = /** @type {any} */ (containers.get(key));
    c.origin = { x: -size.width / 2, y: -size.height / 2 };
    for (const id of ids) containerKeyOf.set(id, key);
  }

  // ---- absolute coordinates (top-down)
  /** @type {Map<string, { x: number, y: number, z: number, width: number, height: number, depth: number, layer: string }>} */
  const abs = new Map();
  /** @type {string[]} */
  const stack = [];
  for (const { ids, key } of rootSets.values()) {
    const origin = /** @type {any} */ (containers.get(key)).origin;
    for (const id of ids) {
      const p = /** @type {any} */ (placed.get(id));
      const layer = graph.layerOf(id)?.id ?? layers[0].id;
      abs.set(id, { x: origin.x + p.rel.x, y: origin.y + p.rel.y, z: elevation(layer), width: p.width, height: p.height, depth: p.depth, layer });
      stack.push(id);
    }
  }
  while (stack.length) {
    const id = /** @type {string} */ (stack.pop());
    const g = graph.groups.get(id);
    if (!g || g.collapsed || g.children.length === 0) continue;
    const a = /** @type {any} */ (abs.get(id));
    const c = /** @type {any} */ (containers.get(id));
    const header = placed.get(id)?.meta?.header ?? 0;
    c.origin = { x: a.x - a.width / 2 + c.options.padding, y: a.y - a.height / 2 + c.options.padding + header };
    for (const childId of g.children) {
      const p = placed.get(childId);
      if (!p) continue;
      containerKeyOf.set(childId, id);
      abs.set(childId, { x: c.origin.x + p.rel.x, y: c.origin.y + p.rel.y, z: a.z, width: p.width, height: p.height, depth: p.depth, layer: a.layer });
      stack.push(childId);
    }
  }

  // ---- scene elements
  const scene = emptyScene(opts);
  scene.revision = ctx.revision ?? 0;
  const styles = graph.styles ?? {};
  for (const [id, a] of abs) {
    const node = graph.nodes.get(id);
    const p = /** @type {any} */ (placed.get(id));
    if (node) {
      const kind = registry.getKind(node.kind);
      const style = resolveNodeStyle(node, kind, theme, styles);
      /** @type {PositionedNode} */
      const pn = {
        id,
        kind: node.kind,
        label: node.label ?? id,
        x: a.x, y: a.y, z: a.z,
        width: a.width, height: a.height, depth: a.depth,
        layer: a.layer,
        parent: node.parent ?? null,
        longRunning: Boolean(node.longRunning),
        // only queues and stacks (and kinds built on their micro layouts) can stand upright
        orthogonal: Boolean(node.orthogonal ?? /** @type {any} */ (style).orthogonal) && (kind?.layout === stackMicroLayout || kind?.layout === queueMicroLayout),
        capacity: node.capacity,
        items: p.items,
        meta: p.meta,
        style,
        ports: node.ports,
        data: node,
      };
      scene.nodes.push(pn);
      continue;
    }
    const g = /** @type {import('../model/normalize.js').GroupModel} */ (graph.groups.get(id));
    if (g.collapsed || g.children.length === 0) {
      const kind = registry.getKind(g.kind === 'group' ? 'box' : g.kind);
      scene.nodes.push({
        id, kind: g.kind === 'group' ? 'box' : g.kind, label: g.label ?? id,
        x: a.x, y: a.y, z: a.z, width: a.width, height: a.height, depth: a.depth,
        layer: a.layer, parent: g.parent ?? null, isGroup: true, items: [], meta: { collapsed: true, children: g.children.length },
        style: resolveNodeStyle(g, kind, theme, styles), data: g,
      });
    } else {
      scene.groups.push({
        id, kind: g.kind, label: g.label,
        x: a.x, y: a.y, z: a.z, width: a.width, height: a.height, depth: a.depth,
        layer: a.layer, parent: g.parent ?? null, depthLevel: graph.ancestorsOf(id).length,
        style: resolveNodeStyle(g, registry.getKind('box'), theme, styles, true), data: g,
      });
    }
  }

  // ---- layers (planes)
  for (const l of layers) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const a of abs.values()) {
      if (a.layer !== l.id) continue;
      minX = Math.min(minX, a.x - a.width / 2);
      minY = Math.min(minY, a.y - a.height / 2);
      maxX = Math.max(maxX, a.x + a.width / 2);
      maxY = Math.max(maxY, a.y + a.height / 2);
    }
    if (!Number.isFinite(minX)) continue;
    scene.layers.push({
      id: l.id, label: l.label, z: elevation(l.id), order: layerIndex.get(l.id) ?? 0,
      x: (minX + maxX) / 2, y: (minY + maxY) / 2,
      width: maxX - minX + opts.padding * 2, height: maxY - minY + opts.padding * 2, data: l,
    });
  }

  // ---- edges
  /** @type {Map<string, number>} */
  const parallelCount = new Map();
  /** @type {Map<string, number>} */
  const parallelIndex = new Map();
  for (const e of graph.edges.values()) {
    const vf = graph.visibleId(e.from);
    const vt = graph.visibleId(e.to);
    if (vf === vt && e.from !== e.to) continue;
    const key = [vf, vt].sort().join('\u0000');
    parallelIndex.set(e.id, parallelCount.get(key) ?? 0);
    parallelCount.set(key, (parallelCount.get(key) ?? 0) + 1);
  }
  for (const e of graph.edges.values()) {
    checkAbort();
    const vf = graph.visibleId(e.from);
    const vt = graph.visibleId(e.to);
    const selfLoop = e.from === e.to;
    if (vf === vt && !selfLoop) continue;
    const fa = abs.get(vf);
    const ta = abs.get(vt);
    if (!fa || !ta) continue;
    const key = [vf, vt].sort().join('\u0000');
    const from = { id: vf, x: fa.x, y: fa.y, width: fa.width, height: fa.height };
    const to = { id: vt, x: ta.x, y: ta.y, width: ta.width, height: ta.height };
    const crossLayer = fa.z !== ta.z;
    // container shared by both endpoints as direct members?
    const ckF = containerKeyOf.get(vf);
    const ckT = containerKeyOf.get(vt);
    const shared = ckF && ckF === ckT ? containers.get(ckF) : undefined;
    const options = shared?.options ?? opts;
    const routing = crossLayer && options.routing === 'polyline' ? 'straight' : options.routing;
    const router = registry.routers.get(routing) ?? orthogonalRouter;
    /** @type {import('./types.js').RouteRequest} */
    const req = {
      from, to, options,
      fromPort: vf === e.from ? e.fromPort && findPort(graph, e.from, e.fromPort) : undefined,
      toPort: vt === e.to ? e.toPort && findPort(graph, e.to, e.toPort) : undefined,
      index: parallelIndex.get(e.id) ?? 0,
      count: parallelCount.get(key) ?? 1,
      selfLoop,
    };
    if (shared && !crossLayer) {
      const { result, origin } = shared;
      req.fromRank = result.ranks?.get(vf);
      req.toRank = result.ranks?.get(vt);
      const vertical = options.direction === 'DOWN' || options.direction === 'UP';
      const originMain = vertical ? origin.y : origin.x;
      req.rankBands = result.rankBands?.map((b) => ({ start: b.start + originMain, end: b.end + originMain }));
      const via = result.edges?.get(e.id)?.points;
      if (via) req.via = via.map((p) => ({ x: p.x + origin.x, y: p.y + origin.y }));
    }
    let pts2d = router.route(req);
    if (!pts2d || pts2d.length < 2) pts2d = straightRouter.route(req);
    /** @type {{ x: number, y: number, z: number }[]} */
    let points;
    if (!crossLayer) {
      points = pts2d.map((p) => ({ x: p.x, y: p.y, z: fa.z }));
    } else {
      // Manhattan in 3D: route on the source plane up to the last bend, then a vertical riser, then enter the target.
      const riserIdx = pts2d.length > 2 ? pts2d.length - 2 : -1;
      if (riserIdx < 0) {
        const a = pts2d[0];
        const b = pts2d[1];
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        points = routing === 'straight'
          ? [{ ...a, z: fa.z }, { ...b, z: ta.z }]
          : [{ ...a, z: fa.z }, { ...m, z: fa.z }, { ...m, z: ta.z }, { ...b, z: ta.z }];
      } else {
        points = [];
        pts2d.forEach((p, i) => {
          if (i <= riserIdx) points.push({ x: p.x, y: p.y, z: fa.z });
          if (i === riserIdx) points.push({ x: p.x, y: p.y, z: ta.z });
          if (i > riserIdx) points.push({ x: p.x, y: p.y, z: ta.z });
        });
      }
    }
    const kind = registry.getEdgeKind(e.kind);
    scene.edges.push({
      id: e.id, kind: e.kind, from: vf, to: vt, modelFrom: e.from, modelTo: e.to, label: e.label,
      points, length: new Polyline(points).length,
      bidirectional: e.bidirectional, crossLayer, selfLoop,
      style: resolveEdgeStyle(e, kind, theme, styles), data: e,
    });
  }

  // ---- post-processing and scale
  let out = scene;
  for (const pp of registry.postProcessors) {
    const r = pp.process(out, { graph, options: opts, registry });
    if (r) out = r;
  }
  if (opts.scale !== 1) scaleScene(out, opts.scale);
  indexScene(out);
  return out;
}

/**
 * @param {SystemGraph} graph
 * @param {string} nodeId
 * @param {string} portId
 */
function findPort(graph, nodeId, portId) {
  return graph.nodes.get(nodeId)?.ports?.find((p) => p.id === portId);
}

/**
 * Multiply every coordinate and size of a scene.
 * @param {PositionedScene} scene
 * @param {number} s
 */
export function scaleScene(scene, s) {
  for (const n of scene.nodes) {
    n.x *= s; n.y *= s; n.z *= s; n.width *= s; n.height *= s; n.depth *= s;
    for (const it of n.items ?? []) { it.x *= s; it.y *= s; it.width *= s; it.height *= s; if (it.depth) it.depth *= s; }
  }
  for (const g of scene.groups) { g.x *= s; g.y *= s; g.z *= s; g.width *= s; g.height *= s; g.depth *= s; }
  for (const l of scene.layers) { l.x *= s; l.y *= s; l.z *= s; l.width *= s; l.height *= s; }
  for (const e of scene.edges) {
    for (const p of e.points) { p.x *= s; p.y *= s; p.z *= s; }
    e.length *= s;
  }
  return scene;
}

/**
 * Minimal DOMException stand-in for environments without it (older Node).
 */
class DOMExceptionCompat extends Error {
  /** @param {string} message @param {string} name */
  constructor(message, name) {
    super(message);
    this.name = name;
  }
}
