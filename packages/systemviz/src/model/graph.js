// SPDX-License-Identifier: Apache-2.0
import { Emitter } from '../util/emitter.js';
import { normalizeModel } from './normalize.js';

/**
 * @typedef {import('./normalize.js').Model} Model
 * @typedef {import('./normalize.js').NodeModel} NodeModel
 * @typedef {import('./normalize.js').EdgeModel} EdgeModel
 * @typedef {import('./normalize.js').GroupModel} GroupModel
 * @typedef {import('./normalize.js').LayerModel} LayerModel
 * @typedef {import('./normalize.js').LayoutOptionsModel} LayoutOptionsModel
 */

/**
 * Structural events accepted by {@link SystemGraph.apply}. They travel on the
 * same channel as traffic events so an endpoint can push elements into the
 * visualization while it runs.
 *
 * @typedef {(
 *   | { type: 'node.add', node: Partial<NodeModel> & { id: string } }
 *   | { type: 'node.update', id: string, patch: Partial<NodeModel> }
 *   | { type: 'node.remove', id: string }
 *   | { type: 'edge.add', edge: Partial<EdgeModel> & { from: string, to: string } }
 *   | { type: 'edge.update', id: string, patch: Partial<EdgeModel> }
 *   | { type: 'edge.remove', id: string }
 *   | { type: 'group.add', group: Partial<GroupModel> & { id: string } }
 *   | { type: 'group.update', id: string, patch: Partial<GroupModel> }
 *   | { type: 'group.remove', id: string, dissolve?: boolean }
 *   | { type: 'group.expand', id: string }
 *   | { type: 'group.collapse', id: string }
 *   | { type: 'group.toggle', id: string }
 *   | { type: 'layer.add', layer: Partial<LayerModel> & { id: string } }
 *   | { type: 'layer.remove', id: string }
 *   | { type: 'model.replace', model: any }
 *   | { type: 'primitive.op', id: string, op: string, args?: any[] }
 * )} StructuralEvent
 */

/**
 * @typedef {{ type: string, id?: string, structural: boolean }} ChangeEvent
 */

/**
 * Mutable in-memory graph: layers, nodes, edges and nested groups.
 * Emits `change` after every mutation (batched inside {@link SystemGraph.batch}).
 *
 * @extends {Emitter<{ change: ChangeEvent }>}
 */
export class SystemGraph extends Emitter {
  constructor() {
    super();
    /** @type {Map<string, LayerModel>} */
    this.layers = new Map();
    /** @type {Map<string, NodeModel>} */
    this.nodes = new Map();
    /** @type {Map<string, EdgeModel>} */
    this.edges = new Map();
    /** @type {Map<string, GroupModel>} */
    this.groups = new Map();
    /** @type {Record<string, Record<string, any>>} */
    this.styles = {};
    /** @type {LayoutOptionsModel} */
    this.layout = {};
    /** @type {Record<string, any>} */
    this.meta = {};
    /** @type {number} */
    this.revision = 0;
    this._batchDepth = 0;
    /** @type {ChangeEvent[]} */
    this._pending = [];
  }

  /**
   * Build a graph from loose JSON (normalized first).
   * @param {any} json
   * @param {{ defaultKind?: string, strict?: boolean }} [options]
   */
  static fromJSON(json, options) {
    const g = new SystemGraph();
    g.replace(json, options);
    return g;
  }

  /**
   * Replace the whole content with a new model.
   * @param {any} json
   * @param {{ defaultKind?: string, strict?: boolean }} [options]
   */
  replace(json, options) {
    const model = json instanceof SystemGraph ? json.toJSON() : normalizeModel(json, options);
    this.layers = new Map(model.layers.map((l) => [l.id, l]));
    this.nodes = new Map(model.nodes.map((n) => [n.id, n]));
    this.edges = new Map(model.edges.map((e) => [e.id, e]));
    this.groups = new Map(model.groups.map((g) => [g.id, g]));
    this.styles = model.styles ?? {};
    this.layout = model.layout ?? {};
    const { version, layers, nodes, edges, groups, styles, layout, ...rest } = model;
    void version; void layers; void nodes; void edges; void groups; void styles; void layout;
    this.meta = rest;
    this._changed({ type: 'model.replace', structural: true });
    return this;
  }

  /** @returns {Model} */
  toJSON() {
    return {
      ...this.meta,
      version: 1,
      layers: [...this.layers.values()].map((l) => ({ ...l })),
      nodes: [...this.nodes.values()].map((n) => ({ ...n })),
      edges: [...this.edges.values()].map((e) => ({ ...e })),
      groups: [...this.groups.values()].map((g) => ({ ...g, children: [...g.children] })),
      styles: structuredClone(this.styles),
      layout: { ...this.layout },
    };
  }

  clone() {
    return SystemGraph.fromJSON(this.toJSON());
  }

  // ---------------------------------------------------------------- queries

  /** @param {string} id */
  getNode(id) {
    return this.nodes.get(id);
  }

  /** @param {string} id */
  getEdge(id) {
    return this.edges.get(id);
  }

  /** @param {string} id */
  getGroup(id) {
    return this.groups.get(id);
  }

  /** @param {string} id */
  getLayer(id) {
    return this.layers.get(id);
  }

  /**
   * Node or group with the given id.
   * @param {string} id
   * @returns {NodeModel | GroupModel | undefined}
   */
  element(id) {
    return this.nodes.get(id) ?? this.groups.get(id);
  }

  /** @param {string} id */
  has(id) {
    return this.nodes.has(id) || this.groups.has(id);
  }

  /** Layers sorted by z. */
  sortedLayers() {
    return [...this.layers.values()].sort((a, b) => a.z - b.z);
  }

  /**
   * Direct children of a group (or of the root when `parentId` is null).
   * @param {string | null} parentId
   */
  childrenOf(parentId) {
    /** @type {NodeModel[]} */
    const nodes = [];
    /** @type {GroupModel[]} */
    const groups = [];
    for (const n of this.nodes.values()) if ((n.parent ?? null) === parentId) nodes.push(n);
    for (const g of this.groups.values()) if ((g.parent ?? null) === parentId) groups.push(g);
    return { nodes, groups };
  }

  /**
   * All descendant element ids of a group (nodes and groups, any depth).
   * @param {string} groupId
   * @returns {Set<string>}
   */
  descendantsOf(groupId) {
    /** @type {Set<string>} */
    const out = new Set();
    const stack = [groupId];
    while (stack.length) {
      const id = /** @type {string} */ (stack.pop());
      const g = this.groups.get(id);
      if (!g) continue;
      for (const c of g.children) {
        if (out.has(c)) continue;
        out.add(c);
        if (this.groups.has(c)) stack.push(c);
      }
    }
    return out;
  }

  /**
   * Group chain from the nearest parent up to the root.
   * @param {string} id
   * @returns {string[]}
   */
  ancestorsOf(id) {
    const out = [];
    let p = this.element(id)?.parent ?? null;
    while (p) {
      out.push(p);
      p = this.groups.get(p)?.parent ?? null;
    }
    return out;
  }

  /**
   * Nearest collapsed ancestor group, or null if the element is visible.
   * @param {string} id
   * @returns {string | null}
   */
  collapsedAncestor(id) {
    const chain = this.ancestorsOf(id);
    for (let i = chain.length - 1; i >= 0; i--) {
      if (this.groups.get(chain[i])?.collapsed) return chain[i];
    }
    return null;
  }

  /**
   * The id that represents `id` in the current (collapsed) view.
   * @param {string} id
   */
  visibleId(id) {
    return this.collapsedAncestor(id) ?? id;
  }

  /**
   * Resolved layer of an element.
   * @param {string} id
   */
  layerOf(id) {
    const el = this.element(id);
    const layerId = el?.layer ?? this.sortedLayers()[0]?.id;
    return layerId ? this.layers.get(layerId) : undefined;
  }

  /**
   * Edges incident to an element.
   * @param {string} id
   */
  edgesOf(id) {
    return [...this.edges.values()].filter((e) => e.from === id || e.to === id);
  }

  /**
   * Find an edge between two elements, optionally with a kind.
   * @param {string} from
   * @param {string} to
   * @param {string} [kind]
   */
  findEdge(from, to, kind) {
    let fallback;
    for (const e of this.edges.values()) {
      if (e.from === from && e.to === to) {
        if (!kind || e.kind === kind) return e;
        fallback ??= e;
      }
      if (e.bidirectional && e.from === to && e.to === from) {
        if (!kind || e.kind === kind) return e;
        fallback ??= e;
      }
    }
    return fallback;
  }

  // ------------------------------------------------------------- mutations

  /** @param {Partial<LayerModel> & { id: string }} layer */
  addLayer(layer) {
    const z = layer.z ?? (this.layers.size ? Math.max(...[...this.layers.values()].map((l) => l.z)) + 1 : 0);
    const l = { ...layer, z };
    this.layers.set(l.id, l);
    this._changed({ type: 'layer.add', id: l.id, structural: true });
    return l;
  }

  /** @param {string} id */
  removeLayer(id) {
    if (!this.layers.delete(id)) return false;
    const fallback = this.sortedLayers()[0]?.id;
    for (const n of this.nodes.values()) if (n.layer === id) n.layer = fallback ?? 'default';
    for (const g of this.groups.values()) if (g.layer === id) g.layer = fallback ?? 'default';
    if (!this.layers.size) this.layers.set('default', { id: 'default', z: 0 });
    this._changed({ type: 'layer.remove', id, structural: true });
    return true;
  }

  /** @param {Partial<NodeModel> & { id: string }} node */
  addNode(node) {
    if (this.has(node.id)) throw new Error(`Element "${node.id}" already exists`);
    const parent = node.parent ?? null;
    if (parent && !this.groups.has(parent)) throw new Error(`Unknown group "${parent}"`);
    /** @type {NodeModel} */
    const n = { ...node, id: node.id, kind: node.kind ?? 'service', parent, layer: this._resolveLayer(node.layer, parent) };
    this.nodes.set(n.id, n);
    if (parent) this._attachChild(parent, n.id);
    this._changed({ type: 'node.add', id: n.id, structural: true });
    return n;
  }

  /**
   * @param {string} id
   * @param {Partial<NodeModel>} patch
   */
  updateNode(id, patch) {
    const n = this.nodes.get(id);
    if (!n) throw new Error(`Unknown node "${id}"`);
    const structural = ['kind', 'parent', 'layer', 'width', 'height', 'depth', 'capacity', 'pinned', 'x', 'y', 'ports'].some((k) => k in patch && patch[k] !== n[k]);
    if ('parent' in patch && patch.parent !== n.parent) this.setParent(id, patch.parent ?? null, false);
    Object.assign(n, patch, { id });
    if ('layer' in patch) n.layer = this._resolveLayer(patch.layer, n.parent);
    this._changed({ type: 'node.update', id, structural });
    return n;
  }

  /** @param {string} id */
  removeNode(id) {
    const n = this.nodes.get(id);
    if (!n) return false;
    for (const e of this.edgesOf(id)) this.edges.delete(e.id);
    if (n.parent) this._detachChild(n.parent, id);
    this.nodes.delete(id);
    this._changed({ type: 'node.remove', id, structural: true });
    return true;
  }

  /** @param {Partial<EdgeModel> & { from: string, to: string }} edge */
  addEdge(edge) {
    if (!this.has(edge.from)) throw new Error(`Unknown element "${edge.from}"`);
    if (!this.has(edge.to)) throw new Error(`Unknown element "${edge.to}"`);
    let id = edge.id;
    if (!id) {
      const base = `${edge.from}->${edge.to}`;
      id = base;
      let i = 2;
      while (this.edges.has(id) || this.has(id)) id = `${base}#${i++}`;
    } else if (this.edges.has(id)) {
      throw new Error(`Edge "${id}" already exists`);
    }
    /** @type {EdgeModel} */
    const e = { ...edge, id, kind: edge.kind ?? 'call' };
    this.edges.set(id, e);
    this._changed({ type: 'edge.add', id, structural: true });
    return e;
  }

  /**
   * @param {string} id
   * @param {Partial<EdgeModel>} patch
   */
  updateEdge(id, patch) {
    const e = this.edges.get(id);
    if (!e) throw new Error(`Unknown edge "${id}"`);
    const structural = ['from', 'to', 'fromPort', 'toPort'].some((k) => k in patch && patch[k] !== e[k]);
    Object.assign(e, patch, { id });
    this._changed({ type: 'edge.update', id, structural });
    return e;
  }

  /** @param {string} id */
  removeEdge(id) {
    if (!this.edges.delete(id)) return false;
    this._changed({ type: 'edge.remove', id, structural: true });
    return true;
  }

  /** @param {Partial<GroupModel> & { id: string }} group */
  addGroup(group) {
    if (this.has(group.id)) throw new Error(`Element "${group.id}" already exists`);
    const parent = group.parent ?? null;
    if (parent && !this.groups.has(parent)) throw new Error(`Unknown group "${parent}"`);
    /** @type {GroupModel} */
    const g = {
      ...group,
      id: group.id,
      kind: group.kind ?? 'group',
      parent,
      children: [],
      collapsed: Boolean(group.collapsed ?? group.kind === 'box'),
      layer: this._resolveLayer(group.layer, parent),
    };
    this.groups.set(g.id, g);
    if (parent) this._attachChild(parent, g.id);
    this.batch(() => {
      for (const c of group.children ?? []) if (this.has(c)) this.setParent(c, g.id, false);
    });
    this._changed({ type: 'group.add', id: g.id, structural: true });
    return g;
  }

  /**
   * @param {string} id
   * @param {Partial<GroupModel>} patch
   */
  updateGroup(id, patch) {
    const g = this.groups.get(id);
    if (!g) throw new Error(`Unknown group "${id}"`);
    if ('parent' in patch && patch.parent !== g.parent) this.setParent(id, patch.parent ?? null, false);
    const { children, ...rest } = patch;
    Object.assign(g, rest, { id });
    if ('layer' in patch) g.layer = this._resolveLayer(patch.layer, g.parent);
    if (children) {
      for (const c of [...g.children]) if (!children.includes(c)) this.setParent(c, g.parent ?? null, false);
      for (const c of children) if (this.has(c)) this.setParent(c, id, false);
    }
    this._changed({ type: 'group.update', id, structural: true });
    return g;
  }

  /**
   * Remove a group. With `dissolve` (default) the children move to the
   * group's parent, otherwise they are removed too.
   * @param {string} id
   * @param {{ dissolve?: boolean }} [options]
   */
  removeGroup(id, options = {}) {
    const g = this.groups.get(id);
    if (!g) return false;
    const dissolve = options.dissolve ?? true;
    this.batch(() => {
      for (const c of [...g.children]) {
        if (dissolve) this.setParent(c, g.parent ?? null, false);
        else if (this.groups.has(c)) this.removeGroup(c, { dissolve: false });
        else this.removeNode(c);
      }
      for (const e of this.edgesOf(id)) this.edges.delete(e.id);
      if (g.parent) this._detachChild(g.parent, id);
      this.groups.delete(id);
    });
    this._changed({ type: 'group.remove', id, structural: true });
    return true;
  }

  /**
   * Move an element into a group (or to the root with null).
   * @param {string} id
   * @param {string | null} parentId
   * @param {boolean} [emit]
   */
  setParent(id, parentId, emit = true) {
    const el = this.element(id);
    if (!el) throw new Error(`Unknown element "${id}"`);
    if (parentId) {
      if (!this.groups.has(parentId)) throw new Error(`Unknown group "${parentId}"`);
      if (parentId === id || this.descendantsOf(id).has(parentId)) throw new Error(`Cannot nest "${id}" inside itself`);
    }
    if (el.parent) this._detachChild(el.parent, id);
    el.parent = parentId;
    if (parentId) this._attachChild(parentId, id);
    // re-resolve inherited layers for the moved subtree
    el.layer = this._resolveLayer(el.layer, parentId);
    if (this.groups.has(id)) {
      for (const d of this.descendantsOf(id)) {
        const c = this.element(d);
        if (c) c.layer = this._resolveLayer(c.layer, c.parent);
      }
    }
    if (emit) this._changed({ type: 'parent.change', id, structural: true });
  }

  /** @param {string} id */
  expand(id) {
    return this._setCollapsed(id, false);
  }

  /** @param {string} id */
  collapse(id) {
    return this._setCollapsed(id, true);
  }

  /** @param {string} id */
  toggle(id) {
    const g = this.groups.get(id);
    if (!g) return false;
    return this._setCollapsed(id, !g.collapsed);
  }

  /**
   * Apply a structural event. `primitive.op` is not handled here (see the
   * primitives module), it is returned untouched so callers can forward it.
   * @param {StructuralEvent} ev
   * @returns {boolean} true when the event was handled
   */
  apply(ev) {
    switch (ev.type) {
      case 'node.add': this.addNode(ev.node); return true;
      case 'node.update': this.updateNode(ev.id, ev.patch); return true;
      case 'node.remove': this.removeNode(ev.id); return true;
      case 'edge.add': this.addEdge(ev.edge); return true;
      case 'edge.update': this.updateEdge(ev.id, ev.patch); return true;
      case 'edge.remove': this.removeEdge(ev.id); return true;
      case 'group.add': this.addGroup(ev.group); return true;
      case 'group.update': this.updateGroup(ev.id, ev.patch); return true;
      case 'group.remove': this.removeGroup(ev.id, { dissolve: ev.dissolve }); return true;
      case 'group.expand': this.expand(ev.id); return true;
      case 'group.collapse': this.collapse(ev.id); return true;
      case 'group.toggle': this.toggle(ev.id); return true;
      case 'layer.add': this.addLayer(ev.layer); return true;
      case 'layer.remove': this.removeLayer(ev.id); return true;
      case 'model.replace': this.replace(ev.model); return true;
      default: return false;
    }
  }

  /**
   * Run several mutations and emit a single `change` event at the end.
   * @template T
   * @param {() => T} fn
   * @returns {T}
   */
  batch(fn) {
    this._batchDepth++;
    try {
      return fn();
    } finally {
      this._batchDepth--;
      if (this._batchDepth === 0 && this._pending.length) {
        const pending = this._pending;
        this._pending = [];
        const structural = pending.some((p) => p.structural);
        this.revision++;
        this.emit('change', { type: pending.length === 1 ? pending[0].type : 'batch', structural });
      }
    }
  }

  // --------------------------------------------------------------- private

  /**
   * @param {string | undefined} layer
   * @param {string | null} parent
   */
  _resolveLayer(layer, parent) {
    if (layer && this.layers.has(layer)) return layer;
    let p = parent;
    while (p) {
      const g = this.groups.get(p);
      if (!g) break;
      if (g.layer && this.layers.has(g.layer)) return g.layer;
      p = g.parent;
    }
    if (!this.layers.size) this.layers.set('default', { id: 'default', z: 0 });
    return this.sortedLayers()[0].id;
  }

  /** @param {string} groupId @param {string} childId */
  _attachChild(groupId, childId) {
    const g = this.groups.get(groupId);
    if (g && !g.children.includes(childId)) g.children.push(childId);
  }

  /** @param {string} groupId @param {string} childId */
  _detachChild(groupId, childId) {
    const g = this.groups.get(groupId);
    if (!g) return;
    const i = g.children.indexOf(childId);
    if (i >= 0) g.children.splice(i, 1);
  }

  /** @param {string} id @param {boolean} collapsed */
  _setCollapsed(id, collapsed) {
    const g = this.groups.get(id);
    if (!g) return false;
    if (g.collapsed === collapsed) return true;
    g.collapsed = collapsed;
    this._changed({ type: collapsed ? 'group.collapse' : 'group.expand', id, structural: true });
    return true;
  }

  /** @param {ChangeEvent} ev */
  _changed(ev) {
    if (this._batchDepth > 0) {
      this._pending.push(ev);
      return;
    }
    this.revision++;
    this.emit('change', ev);
  }
}
