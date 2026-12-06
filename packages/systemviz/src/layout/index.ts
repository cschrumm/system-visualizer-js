// SPDX-License-Identifier: Apache-2.0
import { emptyScene, indexScene } from './scene.js';
import { resolveNodeStyle, resolveEdgeStyle } from './style.js';
import { Polyline } from '../util/math.js';
import { layeredEngine } from './engines/layered.js';
import { treeEngine } from './engines/tree.js';
import { gridEngine, manualEngine, forceEngine } from './engines/simple.js';
import { orthogonalRouter } from './routing/orthogonal.js';
import { straightRouter, polylineRouter } from './routing/straight.js';
import { canStandUpright } from './micro/kinds.js';

export { layeredEngine, treeEngine, gridEngine, manualEngine, forceEngine, orthogonalRouter, straightRouter, polylineRouter };
export { layeredLayout } from './engines/layered.js';
export { treeLayout } from './engines/tree.js';
export { gridLayout, manualLayout, forceLayout } from './engines/simple.js';
export { routeOrthogonal, routeGeneric } from './routing/orthogonal.js';
export { emptyScene, indexScene, boundsInfo } from './scene.js';
export { resolveNodeStyle, resolveEdgeStyle } from './style.js';
export * from './micro/index.js';

import type { LayoutGraph, LayoutOptions, LayoutResult, RouteRequest } from './types.js';
import type { PositionedItem, PositionedNode, PositionedScene, ResolvedNodeStyle } from './scene.js';
import type { GroupModel, NodeModel } from '../model/normalize.js';
import type { SystemGraph } from '../model/graph.js';
import type { Registry } from '../registry.js';
import type { Theme } from '../theme.js';

/** Built-in engines, registered by {@link installBuiltinLayouts}. */
export const builtinEngines = [layeredEngine, treeEngine, gridEngine, manualEngine, forceEngine];
/** Built-in routers. */
export const builtinRouters = [orthogonalRouter, straightRouter, polylineRouter];

/**
 * Register the built-in engines and routers on a registry (idempotent).
 */
export function installBuiltinLayouts(registry: Registry): Registry {
  for (const e of builtinEngines) if (!registry.layouts.has(e.id)) registry.registerLayout(e);
  for (const r of builtinRouters) if (!registry.routers.has(r.id)) registry.registerRouter(r);
  return registry;
}

export const DEFAULT_LAYOUT_OPTIONS: LayoutOptions = {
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
 */
export function resolveLayoutOptions(...layers: (Partial<LayoutOptions> | Record<string, any> | undefined)[]): LayoutOptions {
  const out: any = { ...DEFAULT_LAYOUT_OPTIONS };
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
 * @param orthogonal  the node stands its items upright (see {@link canStandUpright})
 */
export function computeNodeSize(node: NodeModel, registry: Registry, options: LayoutOptions, orthogonal = false) {
  const kind = registry.getKind(node.kind);
  if (kind.layout) {
    const r = kind.layout(node, { kind, options, registry, orthogonal });
    return { width: node.width ?? r.width, height: node.height ?? r.height, depth: node.depth ?? r.depth ?? kind.depth ?? 24, items: r.items ?? [], meta: r.meta ?? {}, rise: r.rise ?? 0 };
  }
  return { width: node.width ?? kind.width ?? 110, height: node.height ?? kind.height ?? 48, depth: node.depth ?? kind.depth ?? 24, items: [] as PositionedItem[], meta: {}, rise: 0 };
}

export interface LayoutContext {
  registry: Registry;
  theme: Theme;
  options?: Partial<LayoutOptions>;
  signal?: AbortSignal;
  revision?: number;
}

/** Size and position (relative to its container) of a laid-out member. */
type Placed = { rel: { x: number, y: number }, width: number, height: number, depth: number, items: PositionedItem[], meta: Record<string, any>, rise?: number };
/** Absolute (top-down) placement of a member. */
type Abs = { x: number, y: number, z: number, width: number, height: number, depth: number, layer: string };
type Container = { result: LayoutResult, options: LayoutOptions, origin: { x: number, y: number } };

/**
 * Run the whole pipeline: sizes, compound bottom-up layout, layer stacking,
 * edge routing, post-processing. Returns a renderer-independent scene.
 */
export async function runLayout(graph: SystemGraph, ctx: LayoutContext): Promise<PositionedScene> {
  const { registry, theme, signal } = ctx;
  installBuiltinLayouts(registry);
  const opts = resolveLayoutOptions(graph.layout, ctx.options);
  const checkAbort = () => {
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMExceptionCompat('Layout aborted', 'AbortError');
  };

  const layers = graph.sortedLayers();
  const layerIndex = new Map(layers.map((l, i) => [l.id, i]));
  const elevation = (layerId: string) => (graph.layers.get(layerId)?.z ?? layerIndex.get(layerId) ?? 0) * opts.layerGap;

  const placed = new Map<string, Placed>();
  const containers = new Map<string, Container>();
  const styles = graph.styles ?? {};
  const nodeStyles = new Map<string, ResolvedNodeStyle>();
  const styleOf = (node: NodeModel) => {
    let style = nodeStyles.get(node.id);
    if (!style) nodeStyles.set(node.id, (style = resolveNodeStyle(node, registry.getKind(node.kind), theme, styles)));
    return style;
  };
  /** only queues, stacks and trees (and kinds built on their micro layouts) can stand upright */
  const isUpright = (node: NodeModel) => Boolean(node.orthogonal ?? (styleOf(node) as any).orthogonal) && canStandUpright(registry.getKind(node.kind));

  const parentOf = (id: string) => graph.element(id)?.parent ?? null;

  /**
   * Nearest ancestor-or-self of `id` that is a direct child of container `c`.
   */
  const memberUnder = (c: string | null, id: string) => {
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
   */
  const layoutContainer = async (containerId: string | null, memberIds: string[], inherited: LayoutOptions, key: string): Promise<{ width: number, height: number }> => {
    checkAbort();
    const group = containerId ? graph.groups.get(containerId) : undefined;
    const options = resolveLayoutOptions(inherited, group?.layout);
    const lg: LayoutGraph = { nodes: [], edges: [] };
    for (const id of memberIds) {
      const node = graph.nodes.get(id);
      if (node) {
        const size = computeNodeSize(node, registry, options, isUpright(node));
        placed.set(id, { rel: { x: 0, y: 0 }, ...size });
        lg.nodes.push({ id, width: size.width, height: size.height, x: node.x, y: node.y, pinned: node.pinned, ports: node.ports, weight: (node as any).weight, data: node });
        continue;
      }
      const g = graph.groups.get(id);
      if (!g) continue;
      if (g.collapsed || g.children.length === 0) {
        const kind = registry.getKind(g.kind === 'group' ? 'box' : g.kind);
        const width = g.width ?? kind.width ?? 130;
        const height = g.height ?? kind.height ?? 56;
        placed.set(id, { rel: { x: 0, y: 0 }, width, height, depth: kind.depth ?? 24, items: [], meta: {} });
        lg.nodes.push({ id, width, height, x: g.x, y: g.y, pinned: g.pinned, data: g });
      } else {
        const inner = await layoutContainer(id, g.children.filter((c) => graph.has(c)), options, id);
        const header = g.label ? (options.headerHeight ?? 22) : 0;
        const width = inner.width + options.padding * 2;
        const height = inner.height + options.padding * 2 + header;
        placed.set(id, { rel: { x: 0, y: 0 }, width, height, depth: 8, items: [], meta: { header } });
        // a group's x/y pin its center, as for nodes (manual engine; force with `pinned`)
        lg.nodes.push({ id, width, height, x: g.x, y: g.y, pinned: g.pinned, data: g });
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
  const rootSets = new Map<string, { ids: string[], key: string }>();
  if (opts.strategy === 'joint') {
    rootSets.set('__root', { ids: topIds, key: '__root' });
  } else {
    for (const id of topIds) {
      const layerId = graph.layerOf(id)?.id ?? layers[0].id;
      const key = `__root:${layerId}`;
      let set = rootSets.get(key);
      if (!set) rootSets.set(key, (set = { ids: [], key }));
      set.ids.push(id);
    }
  }
  /** member id -> container key */
  const containerKeyOf = new Map<string, string>();
  for (const { ids, key } of rootSets.values()) {
    const size = await layoutContainer(null, ids, opts, key);
    const c = containers.get(key) as Container;
    c.origin = { x: -size.width / 2, y: -size.height / 2 };
    for (const id of ids) containerKeyOf.set(id, key);
  }

  // ---- absolute coordinates (top-down)
  const abs = new Map<string, Abs>();
  const stack: string[] = [];
  for (const { ids, key } of rootSets.values()) {
    const origin = (containers.get(key) as Container).origin;
    for (const id of ids) {
      const p = placed.get(id) as Placed;
      const layer = graph.layerOf(id)?.id ?? layers[0].id;
      abs.set(id, { x: origin.x + p.rel.x, y: origin.y + p.rel.y, z: elevation(layer), width: p.width, height: p.height, depth: p.depth, layer });
      stack.push(id);
    }
  }
  while (stack.length) {
    const id = stack.pop() as string;
    const g = graph.groups.get(id);
    if (!g || g.collapsed || g.children.length === 0) continue;
    const a = abs.get(id) as Abs;
    const c = containers.get(id) as Container;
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

  // ---- layer elevations: upright items must not reach into the layer above
  const upright = new Set<string>();
  const tops = new Map<string, number>();
  for (const [id, a] of abs) {
    const node = graph.nodes.get(id);
    if (!node || !isUpright(node)) continue;
    upright.add(id);
    tops.set(a.layer, Math.max(tops.get(a.layer) ?? 0, a.depth + ((placed.get(id) as Placed).rise ?? 0)));
  }
  const elevations = layerElevations(layers.map((l) => ({ id: l.id, z: elevation(l.id) })), tops, opts.layerGap);
  for (const a of abs.values()) a.z = elevations.get(a.layer)?.z ?? a.z;

  // ---- scene elements
  const scene = emptyScene(opts);
  scene.revision = ctx.revision ?? 0;
  for (const [id, a] of abs) {
    const node = graph.nodes.get(id);
    const p = placed.get(id) as Placed;
    if (node) {
      const style = styleOf(node);
      const pn: PositionedNode = {
        id,
        kind: node.kind,
        label: node.label ?? id,
        x: a.x, y: a.y, z: a.z,
        width: a.width, height: a.height, depth: a.depth,
        layer: a.layer,
        parent: node.parent ?? null,
        longRunning: Boolean(node.longRunning),
        orthogonal: upright.has(id),
        rise: upright.has(id) ? p.rise ?? 0 : 0,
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
    const g = graph.groups.get(id) as GroupModel;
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
      id: l.id, label: l.label, z: elevations.get(l.id)?.z ?? elevation(l.id), shift: elevations.get(l.id)?.shift ?? 0, order: layerIndex.get(l.id) ?? 0,
      x: (minX + maxX) / 2, y: (minY + maxY) / 2,
      width: maxX - minX + opts.padding * 2, height: maxY - minY + opts.padding * 2, data: l,
    });
  }

  // ---- edges
  const parallelCount = new Map<string, number>();
  const parallelIndex = new Map<string, number>();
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
    const req: RouteRequest = {
      from, to, options,
      fromPort: vf === e.from && e.fromPort ? findPort(graph, e.from, e.fromPort) : undefined,
      toPort: vt === e.to && e.toPort ? findPort(graph, e.to, e.toPort) : undefined,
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
    let points: { x: number, y: number, z: number }[];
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

/** Gap kept between the top of upright items and the layer above them. */
export function uprightClearance(layerGap: number) {
  return Math.max(16, 0.1 * layerGap);
}

/**
 * Elevation of each layer: its nominal elevation, raised when the upright
 * items on a lower layer (`tops`: their highest point above that layer's
 * plane) would come closer to it than {@link uprightClearance}. A raise
 * carries over to every layer above, so the spacing between them is kept.
 * Layers sharing a nominal elevation stay on one plane.
 *
 * @param layers  in ascending order of nominal elevation
 */
export function layerElevations(layers: { id: string, z: number }[], tops: Map<string, number>, layerGap: number): Map<string, { z: number, shift: number }> {
  const clearance = uprightClearance(layerGap);
  const out = new Map<string, { z: number, shift: number }>();
  let shift = 0;
  /** highest upright point of the levels below the current one */
  let ceiling = -Infinity;
  let level = NaN;
  let levelCeiling = -Infinity;
  for (const l of layers) {
    if (l.z !== level) {
      ceiling = Math.max(ceiling, levelCeiling);
      levelCeiling = -Infinity;
      level = l.z;
      const need = ceiling + clearance - (l.z + shift);
      if (need > 0) shift += need;
    }
    const z = l.z + shift;
    out.set(l.id, { z, shift });
    const top = tops.get(l.id) ?? 0;
    if (top > 0) levelCeiling = Math.max(levelCeiling, z + top);
  }
  return out;
}

function findPort(graph: SystemGraph, nodeId: string, portId: string) {
  return graph.nodes.get(nodeId)?.ports?.find((p) => p.id === portId);
}

/**
 * Multiply every coordinate and size of a scene.
 */
export function scaleScene(scene: PositionedScene, s: number): PositionedScene {
  for (const n of scene.nodes) {
    n.x *= s; n.y *= s; n.z *= s; n.width *= s; n.height *= s; n.depth *= s;
    if (n.rise) n.rise *= s;
    for (const it of n.items ?? []) {
      it.x *= s; it.y *= s; it.width *= s; it.height *= s; if (it.depth) it.depth *= s;
      const u = it.upright;
      if (u) { u.x *= s; u.rise *= s; u.width *= s; u.height *= s; u.depth *= s; }
    }
  }
  for (const g of scene.groups) { g.x *= s; g.y *= s; g.z *= s; g.width *= s; g.height *= s; g.depth *= s; }
  for (const l of scene.layers) { l.x *= s; l.y *= s; l.z *= s; l.width *= s; l.height *= s; if (l.shift) l.shift *= s; }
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
  constructor(message: string, name: string) {
    super(message);
    this.name = name;
  }
}
