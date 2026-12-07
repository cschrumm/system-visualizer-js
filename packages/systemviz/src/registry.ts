// SPDX-License-Identifier: Apache-2.0
import { lightTheme, darkTheme } from './theme.js';
import { builtinEngines, builtinRouters } from './layout/index.js';
import { builtinPrimitives } from './primitives/index.js';
import { builtinSources } from './adapters/index.js';

import type { NodeModel } from './model/normalize.js';
import type { LayoutEngine, Router, PostProcessor, MicroLayout } from './layout/types.js';
import type { Theme } from './theme.js';
import type { Sink } from './adapters/index.js';

/** Definition of a node kind (built-in or custom primitive). */
export interface KindDefinition {
  kind: string;
  shape?: 'box' | 'rounded' | 'cylinder' | 'bar' | 'sphere' | 'plane' | 'hexagon' | 'capsule' | 'frame';
  width?: number;
  height?: number;
  depth?: number;
  color?: string;
  /** true for data-structure primitives (stack, queue, tree, ...) */
  primitive?: boolean;
  /** micro layout producing items inside the node */
  layout?: MicroLayout;
  /** runtime operations (push, pop, ...) */
  ops?: Record<string, (node: NodeModel, ...args: any[]) => any>;
  /** JSON-schema-ish description of node properties */
  schema?: Record<string, any>;
  /** default node properties (e.g. capacity) */
  defaults?: Record<string, any>;
  /** alternative kind names (e.g. bus for topic) */
  aliases?: string[];
  /** renderer-specific overrides keyed by renderer id */
  render?: Record<string, any>;
}

export interface EdgeKindDefinition {
  kind: string;
  color?: string;
  dash?: boolean;
  arrow?: boolean;
  width?: number;
  particleColor?: string;
  particleSize?: number;
  /** relative particle speed multiplier */
  speed?: number;
  /** how long this kind of operation takes, in ms or a `[min, max]` range; edges and styles override it */
  latency?: number | [number, number];
  /** when a primitive op bound to this kind fires */
  opAt?: 'spawn' | 'arrive';
  /** primitive op to trigger ('enqueue', 'dequeue', 'push', 'pop', ...) */
  op?: string;
  opTarget?: 'from' | 'to';
  /** more primitive ops, for kinds that act on both ends (`move`: dequeue at spawn, enqueue on arrival); they run after `op` */
  ops?: EdgeKindOp[];
}

/** A primitive op an edge kind runs on one end of the edge, when its particle spawns or arrives. */
export interface EdgeKindOp {
  /** primitive op to trigger ('enqueue', 'dequeue', 'push', 'pop', ...) */
  op: string;
  /** when it fires */
  at: 'spawn' | 'arrive';
  /** the node it runs on */
  target: 'from' | 'to';
}

export type SourceFactory = (sink: Sink, spec: any) => () => void;

export type DslKeywordHandler = (ctx: {
  args: any[];
  attrs: Record<string, any>;
  model: any;
  scope: { group: string | null; layer: string | null };
  line: number;
  declare: (id: string) => void;
}) => void;

export interface Plugin {
  id: string;
  install: (viz: any) => void | (() => void);
}

export interface RegisterOptions {
  override?: boolean;
}

/**
 * Registry of every extension point. Registrations are additive; registering
 * an existing id throws unless `override` is set, so third-party plugins
 * cannot silently clobber each other.
 */
export class Registry {
  kinds = new Map<string, KindDefinition>();
  edgeKinds = new Map<string, EdgeKindDefinition>();
  layouts = new Map<string, LayoutEngine>();
  routers = new Map<string, Router>();
  postProcessors: PostProcessor[] = [];
  themes = new Map<string, Theme>();
  sources = new Map<string, SourceFactory>();
  dslKeywords = new Map<string, DslKeywordHandler>();
  plugins = new Map<string, Plugin>();

  _set<T>(map: Map<string, T>, id: string, value: T, options: RegisterOptions | undefined, what: string): T {
    if (map.has(id) && !options?.override) throw new Error(`${what} "${id}" is already registered (pass { override: true } to replace it)`);
    map.set(id, value);
    return value;
  }

  /** Register a node kind. */
  registerKind(def: KindDefinition, options?: RegisterOptions): KindDefinition {
    if (!def?.kind) throw new Error('kind definition needs a "kind"');
    this._set(this.kinds, def.kind, def, options, 'Kind');
    for (const alias of def.aliases ?? []) this._set(this.kinds, alias, def, options, 'Kind');
    return def;
  }

  /** Register a data-structure primitive (a kind with a micro layout and operations). */
  registerPrimitive(def: KindDefinition, options?: RegisterOptions): KindDefinition {
    return this.registerKind({ ...def, primitive: true }, options);
  }

  getKind(kind: string): KindDefinition {
    return this.kinds.get(kind) ?? this.kinds.get('generic') ?? { kind, shape: 'box', width: 120, height: 48, depth: 24 };
  }

  registerEdgeKind(def: EdgeKindDefinition, options?: RegisterOptions): EdgeKindDefinition {
    if (!def?.kind) throw new Error('edge kind definition needs a "kind"');
    return this._set(this.edgeKinds, def.kind, def, options, 'Edge kind');
  }

  getEdgeKind(kind: string): EdgeKindDefinition {
    return this.edgeKinds.get(kind) ?? this.edgeKinds.get('generic') ?? { kind, arrow: true };
  }

  registerLayout(engine: LayoutEngine, options?: RegisterOptions): LayoutEngine {
    if (!engine?.id || typeof engine.layout !== 'function') throw new Error('layout engine needs an "id" and a layout() method');
    return this._set(this.layouts, engine.id, engine, options, 'Layout engine');
  }

  getLayout(id: string): LayoutEngine {
    const e = this.layouts.get(id);
    if (!e) throw new Error(`Unknown layout engine "${id}". Registered: ${[...this.layouts.keys()].join(', ')}`);
    return e;
  }

  registerRouter(router: Router, options?: RegisterOptions): Router {
    if (!router?.id || typeof router.route !== 'function') throw new Error('router needs an "id" and a route() method');
    return this._set(this.routers, router.id, router, options, 'Router');
  }

  getRouter(id: string): Router {
    const r = this.routers.get(id);
    if (!r) throw new Error(`Unknown router "${id}". Registered: ${[...this.routers.keys()].join(', ')}`);
    return r;
  }

  /** Layout post-processors run in registration order after routing. */
  registerPostProcessor(pp: PostProcessor): PostProcessor {
    if (!pp?.id || typeof pp.process !== 'function') throw new Error('post-processor needs an "id" and a process() method');
    if (this.postProcessors.some((p) => p.id === pp.id)) throw new Error(`Post-processor "${pp.id}" is already registered`);
    this.postProcessors.push(pp);
    return pp;
  }

  unregisterPostProcessor(id: string): void {
    this.postProcessors = this.postProcessors.filter((p) => p.id !== id);
  }

  registerTheme(theme: Theme, options?: RegisterOptions): Theme {
    if (!theme?.id) throw new Error('theme needs an "id"');
    return this._set(this.themes, theme.id, theme, options, 'Theme');
  }

  /** Register an input adapter (`viz.connect({ type })`). */
  registerSource(type: string, factory: SourceFactory, options?: RegisterOptions): SourceFactory {
    return this._set(this.sources, type, factory, options, 'Source');
  }

  /** Register a DSL statement keyword. */
  registerDslKeyword(keyword: string, handler: DslKeywordHandler, options?: RegisterOptions): DslKeywordHandler {
    return this._set(this.dslKeywords, keyword, handler, options, 'DSL keyword');
  }

  registerPlugin(plugin: Plugin, options?: RegisterOptions): Plugin {
    if (!plugin?.id || typeof plugin.install !== 'function') throw new Error('plugin needs an "id" and an install() method');
    return this._set(this.plugins, plugin.id, plugin, options, 'Plugin');
  }

  /** Create an independent copy (useful for per-visualization overrides). */
  clone(): Registry {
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
export const builtinKinds: KindDefinition[] = [
  { kind: 'service', shape: 'rounded', width: 120, height: 48, depth: 24 },
  { kind: 'database', shape: 'cylinder', width: 72, height: 64, depth: 72 },
  { kind: 'cache', shape: 'cylinder', width: 64, height: 48, depth: 64 },
  { kind: 'client', shape: 'capsule', width: 100, height: 44, depth: 20 },
  { kind: 'external', shape: 'hexagon', width: 110, height: 52, depth: 20 },
  { kind: 'gateway', shape: 'hexagon', width: 120, height: 52, depth: 24 },
  { kind: 'function', shape: 'rounded', width: 100, height: 40, depth: 16 },
  { kind: 'storage', shape: 'box', width: 90, height: 56, depth: 60 },
  { kind: 'generic', shape: 'box', width: 110, height: 48, depth: 24 },
];

/** Built-in edge kinds. */
export const builtinEdgeKinds: EdgeKindDefinition[] = [
  { kind: 'call', arrow: true },
  { kind: 'reply', arrow: true, dash: true, speed: 1.2 },
  { kind: 'publish', arrow: true, op: 'enqueue', opAt: 'arrive', opTarget: 'to' },
  { kind: 'consume', arrow: true, op: 'dequeue', opAt: 'spawn', opTarget: 'from' },
  { kind: 'enqueue', arrow: true, op: 'enqueue', opAt: 'arrive', opTarget: 'to' },
  { kind: 'dequeue', arrow: true, op: 'dequeue', opAt: 'spawn', opTarget: 'from' },
  { kind: 'push', arrow: true, op: 'push', opAt: 'arrive', opTarget: 'to' },
  { kind: 'pop', arrow: true, op: 'pop', opAt: 'spawn', opTarget: 'from' },
  // a redrive or transfer between queues: the source loses its head when the particle leaves, the target gets it on arrival
  { kind: 'move', arrow: true, dash: true, ops: [{ op: 'dequeue', at: 'spawn', target: 'from' }, { op: 'enqueue', at: 'arrive', target: 'to' }] },
  { kind: 'error', arrow: true, dash: true },
  { kind: 'retry', arrow: true, dash: true, speed: 0.8 },
  { kind: 'read', arrow: true },
  { kind: 'write', arrow: true },
  { kind: 'stream', arrow: true, speed: 1.5 },
  { kind: 'generic', arrow: true },
];

/**
 * Create a registry pre-filled with the built-in kinds, primitives, edge kinds,
 * themes, layout engines and routers. Pass `{ defaults: false }` for an empty registry.
 */
export function createRegistry(
  options: { defaults?: boolean; engines?: LayoutEngine[]; routers?: Router[]; primitives?: KindDefinition[]; sources?: Record<string, SourceFactory> } = {},
): Registry {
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
