// SPDX-License-Identifier: Apache-2.0
import { Emitter } from './util/emitter.js';
import { SystemGraph } from './model/graph.js';
import { createRegistry } from './registry.js';
import { resolveTheme } from './theme.js';
import { runLayout, installBuiltinLayouts, computeNodeSize, layerElevations } from './layout/index.js';
import { installBuiltinPrimitives, applyPrimitiveOp } from './primitives/index.js';
import { TrafficEngine } from './traffic/engine.js';
import { createSource, installBuiltinSources } from './adapters/index.js';
import { svgRenderer, renderToString } from './svg/index.js';
import { canStandUpright } from './layout/micro/kinds.js';

import type { PositionedScene, PositionedNode } from './layout/scene.js';
import type { LayoutOptions } from './layout/types.js';
import type { TrafficState, Traversal, NodeStats, TrafficOptions } from './traffic/engine.js';
import type { Theme } from './theme.js';
import type { Registry } from './registry.js';
import type { StructuralEvent } from './model/graph.js';

export interface RendererContext {
  container: HTMLElement | null;
  viz: SystemViz;
  theme: Theme;
  registry: Registry;
}

export interface RendererInstance {
  id: string;
  domElement?: any;
  setScene: (scene: PositionedScene, opts?: { animate?: boolean }) => void;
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
  container: HTMLElement | null;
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
  selected: string | null = null;
  hovered: string | null = null;
  _pluginDisposers: (() => void)[] = [];

  constructor(container: HTMLElement | null, options: VizOptions = {}) {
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
    const factory = options.renderer ?? (container ? svgRenderer() : null);
    if (factory) this.renderer = factory({ container, viz: this, theme: this.theme, registry: this.registry });
    this.graph.on('change', (ev) => {
      this.emit('change', ev);
      if (this._disposed) return;
      if (ev.structural) {
        if (this.autoLayout) this._scheduleLayout();
      } else {
        this._refreshItems();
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
   * Load a model (JSON, normalized model or SystemGraph) and lay it out.
   * To load DSL text, parse it first: `viz.load(parse(source))`.
   */
  async load(model: any): Promise<PositionedScene> {
    if (typeof model === 'string') throw new Error('load() expects a model object. Parse DSL text first: import { parse } from "systemviz/dsl"');
    this.autoLayoutSuspended = true;
    this.graph.replace(model);
    this.autoLayoutSuspended = false;
    this._dirty = false;
    return this.relayout();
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
    this.hooks.onBeforeLayout?.(this.graph, this.layoutOptions as LayoutOptions);
    const p = runLayout(this.graph, { registry: this.registry, theme: this.theme, options: this.layoutOptions, signal: ac.signal, revision })
      .then((scene) => {
        if (ac.signal.aborted || this._disposed) return this.scene ?? scene;
        this.scene = scene;
        this.traffic.setScene(scene);
        this.renderer?.setScene(scene, { animate: this.transition.duration > 0 });
        this.hooks.onAfterLayout?.(scene);
        this.emit('layout', scene);
        return scene;
      })
      .catch((e) => {
        if (e?.name === 'AbortError') return this.scene as PositionedScene;
        this.emit('error', e);
        throw e;
      });
    this._layoutPromise = p;
    return p;
  }

  /** Resolves when no layout is pending. */
  async ready(): Promise<PositionedScene | null> {
    if (this._dirty) await this.relayout();
    else if (this._layoutPromise) await this._layoutPromise;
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
   */
  _refreshItems(): void {
    if (!this.scene) return;
    let changed = false;
    for (const n of this.scene.nodes) {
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
    }
    if (changed) this.renderer?.setScene(this.scene, { animate: true });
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
    for (const d of [...this._disconnects]) d();
    for (const d of this._pluginDisposers) d();
    this.renderer?.dispose();
    this.renderer = null;
    this.traffic.clear();
    this.clear();
  }
}

/** Create a visualization bound to a container element (or `null` for headless use). */
export function createSystemViz(container: HTMLElement | null, options?: VizOptions): SystemViz {
  return new SystemViz(container, options);
}

