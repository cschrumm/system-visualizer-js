// SPDX-License-Identifier: Apache-2.0
import { validateModel, ModelError } from './schema.js';

/**
 * @typedef {object} LayerModel
 * @property {string} id
 * @property {number} z  elevation ordinal (0, 1, 2, ...)
 * @property {string} [label]
 */

/**
 * @typedef {object} PortModel
 * @property {string} id
 * @property {'top'|'bottom'|'left'|'right'} [side]
 * @property {number} [position] 0..1 along the side
 */

/**
 * @typedef {object} NodeModel
 * @property {string} id
 * @property {string} kind
 * @property {string} [label]
 * @property {string} layer
 * @property {string | null} parent
 * @property {number} [width]
 * @property {number} [height]
 * @property {number} [depth]
 * @property {number} [x]
 * @property {number} [y]
 * @property {boolean} [pinned]
 * @property {number} [capacity]
 * @property {any[]} [items]
 * @property {boolean} [longRunning]
 * @property {boolean} [orthogonal]  queues and stacks: stand upright on the layer plane in the 3D perspective view
 * @property {PortModel[]} [ports]
 * @property {string} [material]  name of a material in `advanced.materials`
 * @property {Record<string, any>} [style]
 * @property {any} [internal] optional nested model for drill-down boxes
 */

/**
 * @typedef {object} EdgeModel
 * @property {string} id
 * @property {string} from
 * @property {string} to
 * @property {string} kind
 * @property {string} [label]
 * @property {string} [fromPort]
 * @property {string} [toPort]
 * @property {boolean} [bidirectional]
 * @property {number} [weight]
 * @property {string} [material]  name of a material in `advanced.materials`; the edge is drawn as a tube
 * @property {Record<string, any>} [style]
 */

/**
 * @typedef {object} LayoutOptionsModel
 * @property {string} [engine]
 * @property {'DOWN'|'RIGHT'|'UP'|'LEFT'} [direction]
 * @property {'orthogonal'|'straight'|'polyline'} [routing]
 * @property {'independent'|'joint'} [strategy]
 * @property {number} [nodeGap]
 * @property {number} [rankGap]
 * @property {number} [edgeGap]
 * @property {number} [padding]
 * @property {number} [layerGap]
 * @property {number} [scale]
 */

/**
 * @typedef {object} GroupModel
 * @property {string} id
 * @property {string} kind 'group' or 'box'
 * @property {string} [label]
 * @property {string} layer
 * @property {string | null} parent
 * @property {string[]} children
 * @property {boolean} collapsed
 * @property {LayoutOptionsModel} [layout]
 * @property {Record<string, any>} [style]
 * @property {number} [width]
 * @property {number} [height]
 */

/**
 * @typedef {object} Model
 * @property {1} version
 * @property {LayerModel[]} layers
 * @property {NodeModel[]} nodes
 * @property {EdgeModel[]} edges
 * @property {GroupModel[]} groups
 * @property {Record<string, Record<string, any>>} styles
 * @property {LayoutOptionsModel} layout
 * @property {{ picking?: boolean } & Record<string, any>} [view]  viewer options (`view picking` in the DSL)
 * @property {{ lights?: Record<string, any>[], materials?: Record<string, any>[], shadow?: Record<string, any> }} [advanced]  lights, materials and shadow, see `resolveAdvanced`
 */

/**
 * Expand the port shorthand used by the DSL: `"id"`, `"id/side"` or `"id/side/0.3"`.
 * @param {PortModel | string} port
 * @returns {PortModel}
 */
export function normalizePort(port) {
  if (typeof port !== 'string') return port;
  const [id, side, position] = port.split('/');
  /** @type {PortModel} */
  const out = { id };
  if (side) out.side = /** @type {any} */ (side);
  if (position !== undefined && position !== '') out.position = Number(position);
  return out;
}

/**
 * Normalize loose input into the canonical model: fills defaults, resolves
 * group membership both ways (`children` and `parent`), assigns edge ids,
 * and resolves layer inheritance. Throws {@link ModelError} on invalid input.
 *
 * @param {any} input
 * @param {{ defaultKind?: string, strict?: boolean }} [options]
 * @returns {Model}
 */
export function normalizeModel(input, options = {}) {
  const { defaultKind = 'service', strict = true } = options;
  const { valid, errors } = validateModel(input);
  if (!valid && strict) {
    throw new ModelError(`Invalid model: ${errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`, errors);
  }

  /** @type {LayerModel[]} */
  const layers = (input.layers ?? []).map((l, i) => ({ ...l, id: String(l.id), z: typeof l.z === 'number' ? l.z : i }));
  if (layers.length === 0) layers.push({ id: 'default', z: 0 });
  layers.sort((a, b) => a.z - b.z);
  const layerIds = new Set(layers.map((l) => l.id));
  const defaultLayer = layers[0].id;

  /** @type {Map<string, GroupModel>} */
  const groups = new Map();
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
  /** @type {Map<string, NodeModel>} */
  const nodes = new Map();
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
    let p = g.parent;
    while (p) {
      if (seen.has(p)) throw new ModelError(`Group nesting cycle involving "${g.id}"`, []);
      seen.add(p);
      p = groups.get(p)?.parent ?? null;
    }
  }

  /**
   * Explicit layer of an element or of its nearest ancestor group.
   * @param {NodeModel | GroupModel} el
   */
  const explicitLayer = (el) => {
    if (el.layer && layerIds.has(el.layer)) return el.layer;
    let p = el.parent;
    while (p) {
      const g = groups.get(p);
      if (!g) break;
      if (g.layer && layerIds.has(g.layer)) return g.layer;
      p = g.parent;
    }
    return undefined;
  };
  /** @type {Map<string, string>} */
  const resolved = new Map();
  /** @param {GroupModel} g */
  const resolveGroup = (g) => {
    if (resolved.has(g.id)) return /** @type {string} */ (resolved.get(g.id));
    let layer = explicitLayer(g);
    if (!layer) {
      // infer from children: the most common layer among them
      /** @type {Map<string, number>} */
      const votes = new Map();
      for (const c of g.children) {
        const child = nodes.get(c);
        const l = child ? explicitLayer(child) : groups.get(c) ? resolveGroup(/** @type {GroupModel} */ (groups.get(c))) : undefined;
        if (l) votes.set(l, (votes.get(l) ?? 0) + 1);
      }
      let best = 0;
      for (const [l, n] of votes) if (n > best) { best = n; layer = l; }
    }
    if (layer) resolved.set(g.id, layer);
    return layer;
  };
  for (const g of groups.values()) resolveGroup(g);
  /** @param {NodeModel | GroupModel} el */
  const inherited = (el) => {
    let p = el.parent;
    while (p) {
      if (resolved.has(p)) return /** @type {string} */ (resolved.get(p));
      p = groups.get(p)?.parent ?? null;
    }
    return undefined;
  };
  for (const g of groups.values()) g.layer = resolved.get(g.id) ?? inherited(g) ?? defaultLayer;
  for (const n of nodes.values()) n.layer = explicitLayer(n) ?? inherited(n) ?? defaultLayer;

  /** @type {EdgeModel[]} */
  const edges = [];
  const usedIds = new Set([...nodes.keys(), ...groups.keys()]);
  for (const e of input.edges ?? []) {
    let id = e.id;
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
