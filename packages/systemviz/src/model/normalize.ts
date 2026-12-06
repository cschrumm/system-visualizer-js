// SPDX-License-Identifier: Apache-2.0
import { validateModel, ModelError } from './schema.js';

export interface LayerModel {
  id: string;
  /** elevation ordinal (0, 1, 2, ...) */
  z: number;
  label?: string;
  [key: string]: any;
}

export interface PortModel {
  id: string;
  side?: 'top' | 'bottom' | 'left' | 'right';
  /** 0..1 along the side */
  position?: number;
}

export interface NodeModel {
  id: string;
  kind: string;
  label?: string;
  layer: string;
  parent: string | null;
  width?: number;
  height?: number;
  depth?: number;
  x?: number;
  y?: number;
  pinned?: boolean;
  capacity?: number;
  items?: any[];
  longRunning?: boolean;
  /** queues, stacks and trees: stand the items upright on the base box in the 3D perspective view */
  orthogonal?: boolean;
  /** `orthogonal` items: the height they may reach before they shrink (default: layout `uprightHeight`, else 0.7 × layerGap) */
  uprightHeight?: number;
  /** `orthogonal` items: the smallest scale they shrink to, 0–1 (default 0.4); past it the layers above move up */
  uprightMinScale?: number;
  ports?: PortModel[];
  /** name of a material in `advanced.materials` */
  material?: string;
  style?: Record<string, any>;
  /** optional nested model for drill-down boxes */
  internal?: any;
  [key: string]: any;
}

export interface EdgeModel {
  id: string;
  from: string;
  to: string;
  kind: string;
  label?: string;
  fromPort?: string;
  toPort?: string;
  bidirectional?: boolean;
  weight?: number;
  /** how long the operation takes, in ms or a `[min, max]` range; an event's own `duration` wins */
  latency?: number | [number, number];
  /** name of a material in `advanced.materials`; the edge is drawn as a tube */
  material?: string;
  style?: Record<string, any>;
  [key: string]: any;
}

export interface LayoutOptionsModel {
  engine?: string;
  direction?: 'DOWN' | 'RIGHT' | 'UP' | 'LEFT';
  routing?: 'orthogonal' | 'straight' | 'polyline';
  strategy?: 'independent' | 'joint';
  nodeGap?: number;
  rankGap?: number;
  edgeGap?: number;
  padding?: number;
  layerGap?: number;
  scale?: number;
  [key: string]: any;
}

export interface GroupModel {
  id: string;
  /** 'group' or 'box' */
  kind: string;
  label?: string;
  layer: string;
  parent: string | null;
  children: string[];
  collapsed: boolean;
  layout?: LayoutOptionsModel;
  style?: Record<string, any>;
  /** size of the box drawn while collapsed (or empty) */
  width?: number;
  height?: number;
  /** center in the parent's coordinates: the manual engine places the group there */
  x?: number;
  y?: number;
  /** keep `x`/`y` fixed with engines that honour pinning (force) */
  pinned?: boolean;
  [key: string]: any;
}

export interface Model {
  version: 1;
  layers: LayerModel[];
  nodes: NodeModel[];
  edges: EdgeModel[];
  groups: GroupModel[];
  styles: Record<string, Record<string, any>>;
  layout: LayoutOptionsModel;
  /** viewer options; `view.picking` is the older spelling of `advanced.flags.picking` */
  view?: { picking?: boolean } & Record<string, any>;
  /** lights, materials and shadow, see `resolveAdvanced` */
  advanced?: {
    lights?: Record<string, any>[];
    materials?: Record<string, any>[];
    shadow?: Record<string, any>;
    /** viewer switches; `picking` (default true): click flies the camera to a node, Escape goes back */
    flags?: { picking?: boolean };
  };
  [key: string]: any;
}

/**
 * Expand the port shorthand used by the DSL: `"id"`, `"id/side"` or `"id/side/0.3"`.
 */
export function normalizePort(port: PortModel | string): PortModel {
  if (typeof port !== 'string') return port;
  const [id, side, position] = port.split('/');
  const out: PortModel = { id };
  if (side) out.side = side as PortModel['side'];
  if (position !== undefined && position !== '') out.position = Number(position);
  return out;
}

/**
 * Normalize loose input into the canonical model: fills defaults, resolves
 * group membership both ways (`children` and `parent`), assigns edge ids,
 * and resolves layer inheritance. Throws {@link ModelError} on invalid input.
 */
export function normalizeModel(input: any, options: { defaultKind?: string; strict?: boolean } = {}): Model {
  const { defaultKind = 'service', strict = true } = options;
  const { valid, errors } = validateModel(input);
  if (!valid && strict) {
    throw new ModelError(`Invalid model: ${errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`, errors);
  }

  const layers: LayerModel[] = (input.layers ?? []).map((l: any, i: number) => ({ ...l, id: String(l.id), z: typeof l.z === 'number' ? l.z : i }));
  if (layers.length === 0) layers.push({ id: 'default', z: 0 });
  layers.sort((a, b) => a.z - b.z);
  const layerIds = new Set(layers.map((l) => l.id));
  const defaultLayer = layers[0].id;

  const groups = new Map<string, GroupModel>();
  for (const g of input.groups ?? []) {
    groups.set(g.id, {
      ...g,
      id: String(g.id),
      kind: g.kind ?? 'group',
      parent: g.parent ?? null,
      children: Array.isArray(g.children) ? [...g.children] : [],
      collapsed: Boolean(g.collapsed ?? (g.kind === 'box')),
      layer: g.layer,
    });
  }
  const nodes = new Map<string, NodeModel>();
  for (const n of input.nodes ?? []) {
    nodes.set(n.id, { ...n, id: String(n.id), kind: n.kind ?? defaultKind, parent: n.parent ?? null, layer: n.layer, ...(n.ports ? { ports: n.ports.map(normalizePort) } : {}) });
  }

  // children -> parent
  for (const g of groups.values()) {
    for (const childId of g.children) {
      const node = nodes.get(childId);
      const child = node ?? groups.get(childId);
      if (!child) continue;
      if (child.parent && child.parent !== g.id && strict) {
        throw new ModelError(`Element "${childId}" is listed in both "${child.parent}" and "${g.id}"`, []);
      }
      child.parent = g.id;
    }
  }
  // parent -> children (in case only parent was given)
  for (const el of [...nodes.values(), ...groups.values()]) {
    if (el.parent) {
      const g = groups.get(el.parent);
      if (g && !g.children.includes(el.id)) g.children.push(el.id);
    }
  }
  // cycle check on group nesting
  for (const g of groups.values()) {
    const seen = new Set([g.id]);
    let p: string | null = g.parent;
    while (p) {
      if (seen.has(p)) throw new ModelError(`Group nesting cycle involving "${g.id}"`, []);
      seen.add(p);
      p = groups.get(p)?.parent ?? null;
    }
  }

  /**
   * Explicit layer of an element or of its nearest ancestor group.
   */
  const explicitLayer = (el: NodeModel | GroupModel): string | undefined => {
    if (el.layer && layerIds.has(el.layer)) return el.layer;
    let p: string | null = el.parent;
    while (p) {
      const g = groups.get(p);
      if (!g) break;
      if (g.layer && layerIds.has(g.layer)) return g.layer;
      p = g.parent;
    }
    return undefined;
  };
  const resolved = new Map<string, string>();
  const resolveGroup = (g: GroupModel): string | undefined => {
    if (resolved.has(g.id)) return resolved.get(g.id) as string;
    let layer = explicitLayer(g);
    if (!layer) {
      // infer from children: the most common layer among them
      const votes = new Map<string, number>();
      for (const c of g.children) {
        const child = nodes.get(c);
        const sub = groups.get(c);
        const l = child ? explicitLayer(child) : sub ? resolveGroup(sub) : undefined;
        if (l) votes.set(l, (votes.get(l) ?? 0) + 1);
      }
      let best = 0;
      for (const [l, n] of votes) if (n > best) { best = n; layer = l; }
    }
    if (layer) resolved.set(g.id, layer);
    return layer;
  };
  for (const g of groups.values()) resolveGroup(g);
  const inherited = (el: NodeModel | GroupModel): string | undefined => {
    let p: string | null = el.parent;
    while (p) {
      if (resolved.has(p)) return resolved.get(p) as string;
      p = groups.get(p)?.parent ?? null;
    }
    return undefined;
  };
  for (const g of groups.values()) g.layer = resolved.get(g.id) ?? inherited(g) ?? defaultLayer;
  for (const n of nodes.values()) n.layer = explicitLayer(n) ?? inherited(n) ?? defaultLayer;

  const edges: EdgeModel[] = [];
  const usedIds = new Set<string>([...nodes.keys(), ...groups.keys()]);
  for (const e of input.edges ?? []) {
    let id: string = e.id;
    if (!id) {
      const base = `${e.from}->${e.to}`;
      id = base;
      let n = 2;
      while (usedIds.has(id)) id = `${base}#${n++}`;
    }
    usedIds.add(id);
    edges.push({ ...e, id, from: String(e.from), to: String(e.to), kind: e.kind ?? 'call' });
  }

  return {
    ...input,
    version: 1,
    layers,
    nodes: [...nodes.values()],
    groups: [...groups.values()],
    edges,
    styles: input.styles ?? {},
    layout: { ...(input.layout ?? {}) },
  };
}
