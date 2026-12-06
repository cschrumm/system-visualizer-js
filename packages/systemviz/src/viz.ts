// SPDX-License-Identifier: Apache-2.0
import { Emitter } from './util/emitter.js';
import { SystemGraph, itemChangeIds } from './model/graph.js';
import { createRegistry } from './registry.js';
import { resolveTheme } from './theme.js';
import { runLayout, installBuiltinLayouts, computeNodeSize, layerElevations } from './layout/index.js';
import { installBuiltinPrimitives, applyPrimitiveOp } from './primitives/index.js';
import { TrafficEngine } from './traffic/engine.js';
import { createSource, installBuiltinSources } from './adapters/index.js';
import { svgRenderer, renderToString } from './svg/index.js';
import { canStandUpright } from './layout/micro/kinds.js';
import { isCanvas } from './util/dom.js';
import { validateModel, ModelError } from './model/schema.js';

import type { PositionedScene, PositionedNode } from './layout/scene.js';
import type { LayoutOptions } from './layout/types.js';
import type { TrafficState, Traversal, NodeStats, TrafficOptions } from './traffic/engine.js';
import type { Theme } from './theme.js';
import type { Registry } from './registry.js';
import type { StructuralEvent } from './model/graph.js';

/**
 * Where a visualization renders: a container element the renderer mounts into,
 * or a `<canvas>` the renderer draws into directly (three.js renderer only).
 */
export type VizContainer = HTMLElement | HTMLCanvasElement;

export interface RendererContext {
  /** the element passed to `createSystemViz`; renderers must not append children to a `<canvas>` */
  container: VizContainer | null;
  viz: SystemViz;
  theme: Theme;
  registry: Registry;
}

export interface RendererInstance {
  id: string;
  domElement?: any;
  setScene: (scene: PositionedScene, opts?: { animate?: boolean }) => void;
  /**
   * Optional fast path: only the items of `nodes` changed (their `items`, `meta`
   * and `rise` in `scene`); positions, sizes, edges and labels did not. Called at
   * most once per frame. Renderers without it get `setScene(scene, { animate: true })`.
   */
  updateItems?: (scene: PositionedScene, opts: { animate?: boolean; nodes: ReadonlySet<string> }) => void;
  frame: (state: TrafficState) => void;
  dispose: () => void;
  resize?: () => void;
  fit?: () => void;
  select?: (id: string | null) => void;
  pushPick?: (id: string) => string[];
  popPick?: () => string[];
  clearPicks?: () => string[];
  setTheme?: (theme: Theme) => void;
  setLayerMode?: (mode: 'stacked' | 'exploded' | 'flat', opts?: any) => void;
  isolateLayer?: (id: string | null) => void;
  fadeLayer?: (id: string, opacity: number) => void;
  toString?: () => string;
}

export type RendererFactory = (ctx: RendererContext) => RendererInstance;

export interface Hooks {
  onBeforeLayout?: (graph: SystemGraph, options: LayoutOptions) => void;
  onAfterLayout?: (scene: PositionedScene) => void;
  onTraversal?: (ev: Traversal) => boolean | void;
  onFrame?: (state: TrafficState, viz: SystemViz) => void;
  colorizeNode?: (node: PositionedNode, stats: NodeStats | undefined, theme: Theme) => string;
}

export interface VizOptions {
  /** defaults to the SVG renderer */
  renderer?: RendererFactory;
  layout?: Partial<LayoutOptions> & Record<string, any>;
  registry?: Registry;
  theme?: string | Partial<Theme>;
  traffic?: TrafficOptions;
  transition?: { duration?: number };
  clock?: 'raf' | 'manual';
  /** re-layout on structural change (default true) */
  autoLayout?: boolean;
  hooks?: Hooks;
  /** install registered interaction plugins (default true) */
  plugins?: boolean;
}

export interface LoadOptions {
  /**
   * how to read a string model: `'auto'` (default) picks JSON when the text starts
   * with `{`, otherwise DSL; `'json'` and `'dsl'` force one reader
   */
  format?: 'auto' | 'json' | 'dsl';
  /**
   * reject typos and dangling references instead of loading around them: unknown
   * properties, `undefined` values, unregistered node or edge kinds, undeclared
   * layers, and (in DSL) undeclared edge endpoints. Throws a `ModelError` listing
   * every issue (a `DslError` with the position for DSL text)
   */
  strict?: boolean;
}

/** Events emitted by {@link SystemViz}. */
export type VizEvents = {
  layout: PositionedScene;
  frame: TrafficState;
  select: string | null;
  hover: string | null;
  focus: { id: string | null; picks: string[] };
  traversal: Traversal;
  change: any;
  op: any;
  error: any;
  connect: any;
  disconnect: any;
};

/**
 * The visualization façade: owns the graph, the layout pipeline, the traffic
 * engine and the renderer.
 */
export class SystemViz extends Emitter<VizEvents> {
  container: VizContainer | null;
  options: VizOptions;
  registry: Registry;
  theme: Theme;
  graph: SystemGraph;
  layoutOptions: Partial<LayoutOptions> & Record<string, any>;
  hooks: Hooks;
  transition: { duration: number };
  autoLayout: boolean;
  /** true while load() replaces the graph, so its change events do not trigger a relayout */
  autoLayoutSuspended = false;
  scene: PositionedScene | null = null;
  traffic: TrafficEngine;
  renderer: RendererInstance | null = null;
  _disconnects: (() => void)[] = [];
  _layoutAbort: AbortController | null = null;
  _layoutPromise: Promise<PositionedScene> | null = null;
  _dirty = false;
  _layoutRevision = 0;
  _lastTick = 0;
  _raf = 0;
  _disposed = false;
  /** nodes whose items changed since the renderer last drew them */
  _pendingItems = new Set<string>();
  /** a change the renderer can only show with a full `setScene` */
  _pendingScene = false;
  _flushQueued = false;
  /** item changes made while a layout runs, re-applied to its result ('all' when unknown) */
  _layoutItems: Set<string> | 'all' | null = null;
  selected: string | null = null;
  hovered: string | null = null;
  _pluginDisposers: (() => void)[] = [];

  constructor(container: VizContainer | null, options: VizOptions = {}) {
    super();
    this.container = container;
    this.options = options;
    this.registry = options.registry ?? createRegistry();
    installBuiltinLayouts(this.registry);
    installBuiltinPrimitives(this.registry);
    installBuiltinSources(this.registry);
    this.theme = resolveTheme(options.theme, this.registry.themes);
    this.graph = new SystemGraph();
    this.layoutOptions = { ...(options.layout ?? {}) };
    this.hooks = { ...(options.hooks ?? {}) };
    this.transition = { duration: 400, ...(options.transition ?? {}) };
    this.autoLayout = options.autoLayout ?? true;
    this.traffic = new TrafficEngine({ graph: this.graph, registry: this.registry, theme: this.theme, ...(options.traffic ?? {}) });
    this.traffic.hooks.onTraversal = (ev) => {
      const r = this.hooks.onTraversal?.(ev);
      if (r === false) return false;
      this.emit('traversal', ev);
      return true;
    };
    this.traffic.on('structural', (ev) => {
      try {
        this.update(ev);
      } catch (e) {
        this.emit('error', e);
      }
    });
    this.traffic.on('op', ({ node, op, args }) => {
      try {
        this.op(node, op, ...args);
      } catch (e) {
        this.emit('error', e);
      }
    });
    if (isCanvas(container) && !options.renderer) throw new TypeError('createSystemViz(canvas): a <canvas> needs a canvas renderer. Pass { renderer: threeRenderer() } from "systemviz/three", or mount into a container element instead');
    const factory = options.renderer ?? (container ? svgRenderer() : null);
    if (factory) this.renderer = factory({ container, viz: this, theme: this.theme, registry: this.registry });
    this.graph.on('change', (ev) => {
      this.emit('change', ev);
      if (this._disposed) return;
      if (ev.structural) {
        if (this.autoLayout) this._scheduleLayout();
      } else {
        this._refreshItems(itemChangeIds(ev));
      }
    });
    if (options.plugins ?? true) {
      for (const p of this.registry.plugins.values()) {
        const d = p.install(this);
        if (typeof d === 'function') this._pluginDisposers.push(d);
      }
    }
    if (options.clock !== 'manual' && typeof requestAnimationFrame === 'function') this._startClock();
  }

  // ----------------------------------------------------------------- model

  /**
   * Load a model and lay it out. Accepts a model object (JSON, normalized model or
   * SystemGraph) or text: a JSON document or DSL source. With `format: 'auto'` (the
   * default) text whose first non-blank character is `{` is read as JSON, anything
   * else as DSL. The DSL parser is imported on demand, so apps that only load
   * objects or JSON never pull it in.
   */
  async load(model: any, options: LoadOptions = {}): Promise<PositionedScene> {
    if (typeof model === 'string') model = await this._parseText(model, options.format ?? 'auto', options.strict ?? false);
    else if (options.format && options.format !== 'auto') throw new TypeError(`load(): format "${options.format}" needs a string, got ${model === null ? 'null' : typeof model}`);
    if (model == null || typeof model !== 'object') throw new TypeError(`load() expects a model object or JSON/DSL text, got ${model === null ? 'null' : typeof model}`);
    if (options.strict && !(model instanceof SystemGraph)) {
      const { valid, errors } = validateModel(model, { strict: true, registry: this.registry });
      if (!valid) throw new ModelError(`Invalid model (strict): ${errors.map((e) => `${e.path || '(model)'}: ${e.message}`).join('; ')}`, errors);
    }
    this.autoLayoutSuspended = true;
    this.graph.replace(model);
    this.autoLayoutSuspended = false;
    this._dirty = false;
    return this.relayout();
  }

  /** Turn JSON or DSL text into a model object (see {@link load}). */
  async _parseText(text: string, format: 'auto' | 'json' | 'dsl', strict = false): Promise<any> {
    if (format !== 'auto' && format !== 'json' && format !== 'dsl') throw new TypeError(`load(): unknown format "${String(format)}" (expected "auto", "json" or "dsl")`);
    const json = format === 'json' || (format === 'auto' && /^\s*\{/.test(text.replace(/^\uFEFF/, '')));
    if (json) {
      try {
        return JSON.parse(text.replace(/^\uFEFF/, ''));
      } catch (e) {
        throw new SyntaxError(`load(): invalid JSON model: ${(e as Error).message}`, { cause: e });
      }
    }
    const { parse } = await import('./dsl/index.js');
    return parse(text, { registry: this.registry, strict });
  }

  /** Apply a structural event or run a batch of graph mutations. */
  update(eventOrFn: StructuralEvent | ((graph: SystemGraph) => void)) {
    if (typeof eventOrFn === 'function') {
      this.graph.batch(() => eventOrFn(this.graph));
      return true;
    }
    if (eventOrFn.type === 'primitive.op') {
      this.op(eventOrFn.id, eventOrFn.op, ...(eventOrFn.args ?? []));
      return true;
    }
    return this.graph.apply(eventOrFn);
  }

  /**
   * Run a primitive operation (push, pop, enqueue, dequeue, insert, ...).
   * Handles queue overflow to a dead-letter node and topic fan-out.
   */
  op(nodeId: string, op: string, ...args: any[]): any {
    const result = applyPrimitiveOp(this.graph, this.registry, nodeId, op, args);
    this.emit('op', { node: nodeId, op, args, result });
    if (result?.overflow !== undefined) {
      const dlq = result.deadLetter ?? (this.graph.nodes.get(nodeId) as any)?.['deadLetter'];
      if (dlq && this.graph.nodes.has(dlq)) {
        const edge = this.graph.findEdge(nodeId, dlq);
        if (edge) this.traffic.emit({ from: nodeId, to: dlq, kind: edge.kind === 'call' ? 'enqueue' : edge.kind, payload: result.overflow, status: 'error' });
        else this.op(dlq, 'enqueue', result.overflow);
      }
    }
    if (result?.fanout) {
      for (const e of this.graph.edgesOf(nodeId)) {
        if (e.from !== nodeId || e.to === nodeId) continue;
        this.traffic.emit({ from: nodeId, to: e.to, kind: e.kind === 'call' ? 'consume' : e.kind, payload: result.item });
      }
    }
    return result;
  }

  expand(id: string) {
    return this.graph.expand(id);
  }

  collapse(id: string) {
    return this.graph.collapse(id);
  }

  toggle(id: string) {
    return this.graph.toggle(id);
  }

  // ---------------------------------------------------------------- layout

  /**
   * Re-run the layout pipeline. A running layout is aborted.
   * @param options  merged into the viz layout options
   */
  relayout(options?: Partial<LayoutOptions> & Record<string, any>): Promise<PositionedScene> {
    if (options) Object.assign(this.layoutOptions, options);
    this._dirty = false;
    this._layoutAbort?.abort();
    const ac = new AbortController();
    this._layoutAbort = ac;
    const revision = ++this._layoutRevision;
    this._layoutItems = new Set();
    this.hooks.onBeforeLayout?.(this.graph, this.layoutOptions as LayoutOptions);
    const p = runLayout(this.graph, { registry: this.registry, theme: this.theme, options: this.layoutOptions, signal: ac.signal, revision })
      .then((scene) => {
        if (ac.signal.aborted || this._disposed) return this.scene ?? scene;
        const late = this._layoutItems;
        this._layoutItems = null;
        this.scene = scene;
        this.traffic.setScene(scene);
        // the full redraw below covers every pending item change
        this._pendingItems.clear();
        this._pendingScene = false;
        this.renderer?.setScene(scene, { animate: this.transition.duration > 0 });
        // items that changed while the layout ran are newer than its result
        if (late === 'all') this._refreshItems(null);
        else if (late?.size) this._refreshItems([...late]);
        this.hooks.onAfterLayout?.(scene);
        this.emit('layout', scene);
        return scene;
      })
      .catch((e) => {
        if (e?.name === 'AbortError') return this.scene as PositionedScene;
        if (this._layoutAbort === ac) this._layoutItems = null;
        this.emit('error', e);
        throw e;
      });
    this._layoutPromise = p;
    return p;
  }

  /** Resolves when no layout is pending and the renderer shows every item change. */
  async ready(): Promise<PositionedScene | null> {
    if (this._dirty) await this.relayout();
    else if (this._layoutPromise) await this._layoutPromise;
    this._flushItems();
    return this.scene;
  }

  _scheduleLayout(): void {
    if (this.autoLayoutSuspended) return;
    this._dirty = true;
    queueMicrotask(() => {
      if (this._dirty && !this._disposed) this.relayout().catch(() => {});
    });
  }

  /**
   * Cheap path for item changes (push/pop/enqueue): recompute micro layouts in
   * place. A queue or stack without `capacity`, or a tree, grows with its
   * items, so when one changes size it needs a real relayout instead; so does
   * an `orthogonal` node whose new height moves a layer up or down.
   *
   * The scene is updated at once; the renderer redraws at most once per frame
   * (see {@link _flushItems}), so a burst of operations costs one redraw.
   *
   * @param ids  the nodes whose items changed, or null for any non-structural change
   */
  _refreshItems(ids: readonly string[] | null = null): void {
    const late = this._layoutItems;
    if (late === 'all' || (late && !ids)) this._layoutItems = 'all';
    else if (late && ids) for (const id of ids) late.add(id);
    if (!this.scene) return;
    const scene = this.scene;
    const nodes = ids ? ids.map((id) => scene.nodeById.get(id)).filter((n): n is PositionedNode => n != null) : scene.nodes;
    let changed = false;
    for (const n of nodes) {
      const model = this.graph.nodes.get(n.id);
      if (!model || n.isGroup) continue;
      const kind = this.registry.getKind(model.kind);
      if (!kind.layout) continue;
      const size = computeNodeSize(model, this.registry, this.scene.options, n.orthogonal);
      if (canStandUpright(kind) && this.autoLayout && (size.width !== n.width || size.height !== n.height || (n.orthogonal && this._layersMoveFor(n, size.rise)))) {
        this._scheduleLayout();
        return;
      }
      n.items = size.items;
      n.meta = size.meta;
      if (n.orthogonal) n.rise = size.rise;
      n.data = model;
      changed = true;
      if (ids) this._pendingItems.add(n.id);
    }
    if (!changed) return;
    if (!ids) this._pendingScene = true;
    this._requestFlush();
  }

  /** Redraw pending item changes on the next tick, or on a microtask when no frame loop runs. */
  _requestFlush(): void {
    if (this._flushQueued) return;
    this._flushQueued = true;
    if (!this._raf) queueMicrotask(() => this._flushItems());
  }

  /** Show pending item changes: `updateItems` when the renderer has it, else one `setScene`. */
  _flushItems(): void {
    this._flushQueued = false;
    if (!this._pendingScene && !this._pendingItems.size) return;
    const scene = this.scene;
    const r = this.renderer;
    const nodes = new Set(this._pendingItems);
    const full = this._pendingScene;
    this._pendingItems.clear();
    this._pendingScene = false;
    if (!scene || !r || this._disposed) return;
    if (full || !r.updateItems) r.setScene(scene, { animate: true });
    else r.updateItems(scene, { animate: true, nodes });
  }

  /** Whether giving the upright items of `n` the height `rise` would move any layer. */
  _layersMoveFor(n: PositionedNode, rise: number): boolean {
    const scene = this.scene as PositionedScene;
    if (rise === (n.rise ?? 0)) return false;
    const tops = new Map<string, number>();
    for (const m of scene.nodes) {
      if (!m.orthogonal) continue;
      tops.set(m.layer, Math.max(tops.get(m.layer) ?? 0, m.depth + (m === n ? rise : m.rise ?? 0)));
    }
    const nominal = scene.layers.map((l) => ({ id: l.id, z: l.z - (l.shift ?? 0) })).sort((a, b) => a.z - b.z);
    const next = layerElevations(nominal, tops, scene.options.layerGap);
    return scene.layers.some((l) => Math.abs((next.get(l.id)?.z ?? l.z) - l.z) > 1e-6);
  }

  // --------------------------------------------------------------- traffic

  /**
   * Connect an input source (URL, spec, async iterable, function or Source).
   * Returns a disconnect function.
   */
  connect(source: any): () => void {
    const src = createSource(source, this.registry);
    const stop = src.start({
      emit: (ev) => this.traffic.emit(ev),
      update: (ev) => {
        try {
          this.update(ev);
        } catch (e) {
          this.emit('error', e);
        }
      },
      error: (e) => this.emit('error', e),
    });
    const disconnect = () => {
      stop();
      this._disconnects = this._disconnects.filter((d) => d !== disconnect);
      this.emit('disconnect', src);
    };
    this._disconnects.push(disconnect);
    this.emit('connect', src);
    return disconnect;
  }

  /**
   * Advance the clock manually (tests, custom loops). With the default `raf`
   * clock this runs automatically.
   */
  tick(now: number = typeof performance !== 'undefined' ? performance.now() : Date.now()): TrafficState {
    const dt = this._lastTick ? now - this._lastTick : 16;
    this._lastTick = now;
    const state = this.traffic.tick(now, dt);
    // operations fired by this tick (arrivals, departures) are drawn in this frame
    if (this._flushQueued) this._flushItems();
    this.renderer?.frame(state);
    this.hooks.onFrame?.(state, this);
    this.emit('frame', state);
    return state;
  }

  _startClock(): void {
    const loop = (now: number) => {
      if (this._disposed) return;
      this.tick(now);
      this._raf = requestAnimationFrame(loop);
    };
    this._raf = requestAnimationFrame(loop);
  }

  // ----------------------------------------------------------- interaction

  select(id: string | null): void {
    this.selected = id;
    this.renderer?.select?.(id);
    this.emit('select', id);
  }

  hover(id: string | null): void {
    if (this.hovered === id) return;
    this.hovered = id;
    this.emit('hover', id);
  }

  /**
   * Point the camera at a node and push it onto the pick list (renderers with a
   * camera only; while picking is on, the default, a click does this).
   * @returns the pick list
   */
  focus(id: string): string[] {
    const picks = this.renderer?.pushPick?.(id) ?? [];
    this.emit('focus', { id: picks[picks.length - 1] ?? null, picks });
    return picks;
  }

  /**
   * Pop the pick list and return to the previous pick, or to the overview when
   * it is empty (Escape does this while picking is on). `all` clears the list.
   * @returns the pick list
   */
  unfocus(opts: { all?: boolean } = {}): string[] {
    const picks = (opts.all ? this.renderer?.clearPicks?.() : this.renderer?.popPick?.()) ?? [];
    this.emit('focus', { id: picks[picks.length - 1] ?? null, picks });
    return picks;
  }

  fit(): void {
    this.renderer?.fit?.();
  }

  resize(): void {
    this.renderer?.resize?.();
  }

  /** Layer operations (delegated to renderers that support them). */
  get layers() {
    const r = this.renderer;
    return {
      explode: (factor = 2) => r?.setLayerMode?.('exploded', { factor }),
      collapse: () => r?.setLayerMode?.('flat'),
      stack: () => r?.setLayerMode?.('stacked'),
      isolate: (id: string | null) => r?.isolateLayer?.(id),
      fade: (id: string, opacity: number) => r?.fadeLayer?.(id, opacity),
      reset: () => {
        r?.setLayerMode?.('stacked');
        r?.isolateLayer?.(null);
      },
    };
  }

  /** Switch theme at runtime. */
  setTheme(theme: string | Partial<Theme>): Promise<PositionedScene> {
    this.theme = resolveTheme(theme, this.registry.themes);
    this.traffic.theme = this.theme;
    this.renderer?.setTheme?.(this.theme);
    return this.relayout();
  }

  /** Current scene as an SVG string (any renderer). */
  toSVG(): string {
    if (this.renderer?.id === 'svg' && this.renderer.toString) return this.renderer.toString();
    return this.scene ? renderToString(this.scene, { theme: this.theme }) : '';
  }

  /** Free GPU resources, workers, timers and connections. */
  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;
    if (this._raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._raf);
    this._layoutAbort?.abort();
    this._pendingItems.clear();
    this._pendingScene = false;
    for (const d of [...this._disconnects]) d();
    for (const d of this._pluginDisposers) d();
    this.renderer?.dispose();
    this.renderer = null;
    this.traffic.clear();
    this.clear();
  }
}

/**
 * Create a visualization bound to a container element, a `<canvas>` (with
 * `renderer: threeRenderer()`), or `null` for headless use.
 */
export function createSystemViz(container: VizContainer | null, options?: VizOptions): SystemViz {
  return new SystemViz(container, options);
}

