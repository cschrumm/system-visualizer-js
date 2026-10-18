// SPDX-License-Identifier: Apache-2.0
import { lightTheme, darkTheme } from './theme.js';
import { builtinEngines, builtinRouters } from './layout/index.js';
import { builtinPrimitives } from './primitives/index.js';
import { builtinSources } from './adapters/index.js';

/**
 * @typedef {import('./model/normalize.js').NodeModel} NodeModel
 * @typedef {import('./layout/types.js').LayoutEngine} LayoutEngine
 * @typedef {import('./layout/types.js').Router} Router
 * @typedef {import('./layout/types.js').PostProcessor} PostProcessor
 * @typedef {import('./layout/types.js').MicroLayout} MicroLayout
 * @typedef {import('./theme.js').Theme} Theme
 */

/**
 * Definition of a node kind (built-in or custom primitive).
 *
 * @typedef {object} KindDefinition
 * @property {string} kind
 * @property {'box'|'rounded'|'cylinder'|'bar'|'sphere'|'plane'|'hexagon'|'capsule'|'frame'} [shape]
 * @property {number} [width]
 * @property {number} [height]
 * @property {number} [depth]
 * @property {string} [color]
 * @property {boolean} [primitive]  true for data-structure primitives (stack, queue, tree, ...)
 * @property {MicroLayout} [layout]  micro layout producing items inside the node
 * @property {Record<string, (node: NodeModel, ...args: any[]) => any>} [ops]  runtime operations (push, pop, ...)
 * @property {Record<string, any>} [schema]  JSON-schema-ish description of node properties
 * @property {Record<string, any>} [defaults]  default node properties (e.g. capacity)
 * @property {string[]} [aliases]  alternative kind names (e.g. bus for topic)
 * @property {Record<string, any>} [render]  renderer-specific overrides keyed by renderer id
 */

/**
 * @typedef {object} EdgeKindDefinition
 * @property {string} kind
 * @property {string} [color]
 * @property {boolean} [dash]
 * @property {boolean} [arrow]
 * @property {number} [width]
 * @property {string} [particleColor]
 * @property {number} [particleSize]
 * @property {number} [speed]  relative particle speed multiplier
 * @property {'spawn'|'arrive'} [opAt]  when a primitive op bound to this kind fires
 * @property {string} [op]  primitive op to trigger ('enqueue', 'dequeue', 'push', 'pop', ...)
 * @property {'from'|'to'} [opTarget]
 */

/**
 * @typedef {(sink: { emit: (ev: any) => void, update: (ev: any) => void, error: (e: any) => void }, spec: any) => (() => void)} SourceFactory
 */

/**
 * @typedef {(ctx: { args: any[], attrs: Record<string, any>, model: any, scope: { group: string | null, layer: string | null }, line: number, declare: (id: string) => void }) => void} DslKeywordHandler
 */

/**
 * @typedef {{ id: string, install: (viz: any) => (void | (() => void)) }} Plugin
 */

/**
 * Registry of every extension point. Registrations are additive; registering
 * an existing id throws unless `override` is set, so third-party plugins
 * cannot silently clobber each other.
 */
export class Registry {
  constructor() {
    /** @type {Map<string, KindDefinition>} */
    this.kinds = new Map();
    /** @type {Map<string, EdgeKindDefinition>} */
    this.edgeKinds = new Map();
    /** @type {Map<string, LayoutEngine>} */
    this.layouts = new Map();
    /** @type {Map<string, Router>} */
    this.routers = new Map();
    /** @type {PostProcessor[]} */
    this.postProcessors = [];
    /** @type {Map<string, Theme>} */
    this.themes = new Map();
    /** @type {Map<string, SourceFactory>} */
    this.sources = new Map();
    /** @type {Map<string, DslKeywordHandler>} */
    this.dslKeywords = new Map();
    /** @type {Map<string, Plugin>} */
    this.plugins = new Map();
  }

  /**
   * @template T
   * @param {Map<string, T>} map
   * @param {string} id
   * @param {T} value
   * @param {{ override?: boolean } | undefined} options
   * @param {string} what
   */
  _set(map, id, value, options, what) {
    if (map.has(id) && !options?.override) throw new Error(`${what} "${id}" is already registered (pass { override: true } to replace it)`);
    map.set(id, value);
    return value;
  }

  /**
   * Register a node kind.
   * @param {KindDefinition} def
   * @param {{ override?: boolean }} [options]
   */
  registerKind(def, options) {
    if (!def?.kind) throw new Error('kind definition needs a "kind"');
    this._set(this.kinds, def.kind, def, options, 'Kind');
    for (const alias of def.aliases ?? []) this._set(this.kinds, alias, def, options, 'Kind');
    return def;
  }

  /**
   * Register a data-structure primitive (a kind with a micro layout and operations).
   * @param {KindDefinition} def
   * @param {{ override?: boolean }} [options]
   */
  registerPrimitive(def, options) {
    return this.registerKind({ ...def, primitive: true }, options);
  }

  /** @param {string} kind */
  getKind(kind) {
    return this.kinds.get(kind) ?? this.kinds.get('generic') ?? { kind, shape: 'box', width: 120, height: 48, depth: 24 };
  }

  /**
   * @param {EdgeKindDefinition} def
   * @param {{ override?: boolean }} [options]
   */
  registerEdgeKind(def, options) {
    if (!def?.kind) throw new Error('edge kind definition needs a "kind"');
    return this._set(this.edgeKinds, def.kind, def, options, 'Edge kind');
  }

  /** @param {string} kind */
  getEdgeKind(kind) {
    return this.edgeKinds.get(kind) ?? this.edgeKinds.get('generic') ?? { kind, arrow: true };
  }

  /**
   * @param {LayoutEngine} engine
   * @param {{ override?: boolean }} [options]
   */
  registerLayout(engine, options) {
    if (!engine?.id || typeof engine.layout !== 'function') throw new Error('layout engine needs an "id" and a layout() method');
    return this._set(this.layouts, engine.id, engine, options, 'Layout engine');
  }

  /** @param {string} id */
  getLayout(id) {
    const e = this.layouts.get(id);
    if (!e) throw new Error(`Unknown layout engine "${id}". Registered: ${[...this.layouts.keys()].join(', ')}`);
    return e;
  }

  /**
   * @param {Router} router
   * @param {{ override?: boolean }} [options]
   */
  registerRouter(router, options) {
    if (!router?.id || typeof router.route !== 'function') throw new Error('router needs an "id" and a route() method');
    return this._set(this.routers, router.id, router, options, 'Router');
  }

  /** @param {string} id */
  getRouter(id) {
    const r = this.routers.get(id);
    if (!r) throw new Error(`Unknown router "${id}". Registered: ${[...this.routers.keys()].join(', ')}`);
    return r;
  }

  /**
   * Layout post-processors run in registration order after routing.
   * @param {PostProcessor} pp
   */
  registerPostProcessor(pp) {
    if (!pp?.id || typeof pp.process !== 'function') throw new Error('post-processor needs an "id" and a process() method');
    if (this.postProcessors.some((p) => p.id === pp.id)) throw new Error(`Post-processor "${pp.id}" is already registered`);
    this.postProcessors.push(pp);
    return pp;
  }

  /** @param {string} id */
  unregisterPostProcessor(id) {
    this.postProcessors = this.postProcessors.filter((p) => p.id !== id);
  }

  /**
   * @param {Theme} theme
   * @param {{ override?: boolean }} [options]
   */
  registerTheme(theme, options) {
    if (!theme?.id) throw new Error('theme needs an "id"');
    return this._set(this.themes, theme.id, theme, options, 'Theme');
  }

  /**
   * Register an input adapter (`viz.connect({ type })`).
   * @param {string} type
   * @param {SourceFactory} factory
   * @param {{ override?: boolean }} [options]
   */
  registerSource(type, factory, options) {
    return this._set(this.sources, type, factory, options, 'Source');
  }

  /**
   * Register a DSL statement keyword.
   * @param {string} keyword
   * @param {DslKeywordHandler} handler
   * @param {{ override?: boolean }} [options]
   */
  registerDslKeyword(keyword, handler, options) {
    return this._set(this.dslKeywords, keyword, handler, options, 'DSL keyword');
  }

  /**
   * @param {Plugin} plugin
   * @param {{ override?: boolean }} [options]
   */
  registerPlugin(plugin, options) {
    if (!plugin?.id || typeof plugin.install !== 'function') throw new Error('plugin needs an "id" and an install() method');
    return this._set(this.plugins, plugin.id, plugin, options, 'Plugin');
  }

  /** Create an independent copy (useful for per-visualization overrides). */
  clone() {
    const r = new Registry();
    r.kinds = new Map(this.kinds);
    r.edgeKinds = new Map(this.edgeKinds);
    r.layouts = new Map(this.layouts);
    r.routers = new Map(this.routers);
    r.postProcessors = [...this.postProcessors];
    r.themes = new Map(this.themes);
    r.sources = new Map(this.sources);
    r.dslKeywords = new Map(this.dslKeywords);
    r.plugins = new Map(this.plugins);
    return r;
  }
}

/** Built-in node kinds. Colors come from the theme; these are shapes and sizes. */
export const builtinKinds = /** @type {KindDefinition[]} */ ([
  { kind: 'service', shape: 'rounded', width: 120, height: 48, depth: 24 },
  { kind: 'database', shape: 'cylinder', width: 72, height: 64, depth: 72 },
  { kind: 'cache', shape: 'cylinder', width: 64, height: 48, depth: 64 },
  { kind: 'client', shape: 'capsule', width: 100, height: 44, depth: 20 },
  { kind: 'external', shape: 'hexagon', width: 110, height: 52, depth: 20 },
  { kind: 'gateway', shape: 'hexagon', width: 120, height: 52, depth: 24 },
  { kind: 'function', shape: 'rounded', width: 100, height: 40, depth: 16 },
  { kind: 'storage', shape: 'box', width: 90, height: 56, depth: 60 },
  { kind: 'generic', shape: 'box', width: 110, height: 48, depth: 24 },
]);

/** Built-in edge kinds. */
export const builtinEdgeKinds = /** @type {EdgeKindDefinition[]} */ ([
  { kind: 'call', arrow: true },
  { kind: 'reply', arrow: true, dash: true, speed: 1.2 },
  { kind: 'publish', arrow: true, op: 'enqueue', opAt: 'arrive', opTarget: 'to' },
  { kind: 'consume', arrow: true, op: 'dequeue', opAt: 'spawn', opTarget: 'from' },
  { kind: 'enqueue', arrow: true, op: 'enqueue', opAt: 'arrive', opTarget: 'to' },
  { kind: 'dequeue', arrow: true, op: 'dequeue', opAt: 'spawn', opTarget: 'from' },
  { kind: 'push', arrow: true, op: 'push', opAt: 'arrive', opTarget: 'to' },
  { kind: 'pop', arrow: true, op: 'pop', opAt: 'spawn', opTarget: 'from' },
  { kind: 'error', arrow: true, dash: true },
  { kind: 'retry', arrow: true, dash: true, speed: 0.8 },
  { kind: 'read', arrow: true },
  { kind: 'write', arrow: true },
  { kind: 'stream', arrow: true, speed: 1.5 },
  { kind: 'generic', arrow: true },
]);

/**
 * Create a registry pre-filled with the built-in kinds, primitives, edge kinds,
 * themes, layout engines and routers. Pass `{ defaults: false }` for an empty registry.
 * @param {{ defaults?: boolean, engines?: LayoutEngine[], routers?: Router[], primitives?: KindDefinition[], sources?: Record<string, SourceFactory> }} [options]
 */
export function createRegistry(options = {}) {
  const r = new Registry();
  if (options.defaults === false) return r;
  for (const k of builtinKinds) r.registerKind(k);
  for (const p of builtinPrimitives) r.registerPrimitive(p);
  for (const e of builtinEdgeKinds) r.registerEdgeKind(e);
  r.registerTheme(lightTheme);
  r.registerTheme(darkTheme);
  for (const e of builtinEngines) r.registerLayout(e);
  for (const x of builtinRouters) r.registerRouter(x);
  for (const [type, f] of Object.entries(builtinSources)) r.registerSource(type, f);
  for (const e of options.engines ?? []) r.registerLayout(e);
  for (const x of options.routers ?? []) r.registerRouter(x);
  for (const p of options.primitives ?? []) r.registerPrimitive(p);
  for (const [type, f] of Object.entries(options.sources ?? {})) r.registerSource(type, f);
  return r;
}
