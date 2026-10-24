// SPDX-License-Identifier: Apache-2.0
import { Emitter } from './util/emitter.js';
import { SystemGraph } from './model/graph.js';
import { createRegistry } from './registry.js';
import { resolveTheme } from './theme.js';
import { runLayout, installBuiltinLayouts, computeNodeSize } from './layout/index.js';
import { installBuiltinPrimitives, applyPrimitiveOp } from './primitives/index.js';
import { TrafficEngine, defaultColorizeNode } from './traffic/engine.js';
import { createSource, installBuiltinSources } from './adapters/index.js';
import { svgRenderer, renderToString } from './svg/index.js';
import { stackMicroLayout, queueMicroLayout } from './layout/micro/index.js';

/**
 * @typedef {import('./layout/scene.js').PositionedScene} PositionedScene
 * @typedef {import('./layout/types.js').LayoutOptions} LayoutOptions
 * @typedef {import('./traffic/engine.js').TrafficState} TrafficState
 * @typedef {import('./traffic/engine.js').Traversal} Traversal
 * @typedef {import('./theme.js').Theme} Theme
 */

/**
 * @typedef {object} RendererContext
 * @property {HTMLElement | null} container
 * @property {SystemViz} viz
 * @property {Theme} theme
 * @property {import('./registry.js').Registry} registry
 */

/**
 * @typedef {object} RendererInstance
 * @property {string} id
 * @property {any} [domElement]
 * @property {(scene: PositionedScene, opts?: { animate?: boolean }) => void} setScene
 * @property {(state: TrafficState) => void} frame
 * @property {() => void} dispose
 * @property {() => void} [resize]
 * @property {() => void} [fit]
 * @property {(id: string | null) => void} [select]
 * @property {(id: string) => string[]} [pushPick]
 * @property {() => string[]} [popPick]
 * @property {() => string[]} [clearPicks]
 * @property {(theme: Theme) => void} [setTheme]
 * @property {(mode: 'stacked' | 'exploded' | 'flat', opts?: any) => void} [setLayerMode]
 * @property {(id: string | null) => void} [isolateLayer]
 * @property {(id: string, opacity: number) => void} [fadeLayer]
 * @property {() => string} [toString]
 */

/**
 * @typedef {(ctx: RendererContext) => RendererInstance} RendererFactory
 */

/**
 * @typedef {object} Hooks
 * @property {(graph: SystemGraph, options: LayoutOptions) => void} [onBeforeLayout]
 * @property {(scene: PositionedScene) => void} [onAfterLayout]
 * @property {(ev: Traversal) => boolean | void} [onTraversal]
 * @property {(state: TrafficState, viz: SystemViz) => void} [onFrame]
 * @property {(node: import('./layout/scene.js').PositionedNode, stats: import('./traffic/engine.js').NodeStats | undefined, theme: Theme) => string} [colorizeNode]
 */

/**
 * @typedef {object} VizOptions
 * @property {RendererFactory} [renderer]  defaults to the SVG renderer
 * @property {Partial<LayoutOptions> & Record<string, any>} [layout]
 * @property {import('./registry.js').Registry} [registry]
 * @property {string | Partial<Theme>} [theme]
 * @property {import('./traffic/engine.js').TrafficOptions} [traffic]
 * @property {{ duration?: number }} [transition]
 * @property {'raf' | 'manual'} [clock]
 * @property {boolean} [autoLayout]  re-layout on structural change (default true)
 * @property {Hooks} [hooks]
 * @property {boolean} [plugins]  install registered interaction plugins (default true)
 */

/**
 * The visualization façade: owns the graph, the layout pipeline, the traffic
 * engine and the renderer.
 *
 * @extends {Emitter<{ layout: PositionedScene, frame: TrafficState, select: string | null, hover: string | null, focus: { id: string | null, picks: string[] }, traversal: Traversal, change: any, op: any, error: any, connect: any, disconnect: any }>}
 */
export class SystemViz extends Emitter {
  /**
   * @param {HTMLElement | null} container
   * @param {VizOptions} [options]
   */
  constructor(container, options = {}) {
    super();
    this.container = container;
    this.options = options;
    this.registry = options.registry ?? createRegistry();
    installBuiltinLayouts(this.registry);
    installBuiltinPrimitives(this.registry);
    installBuiltinSources(this.registry);
    /** @type {Theme} */
    this.theme = resolveTheme(options.theme, this.registry.themes);
    this.graph = new SystemGraph();
    /** @type {Partial<LayoutOptions> & Record<string, any>} */
    this.layoutOptions = { ...(options.layout ?? {}) };
    /** @type {Hooks} */
    this.hooks = { ...(options.hooks ?? {}) };
    this.transition = { duration: 400, ...(options.transition ?? {}) };
    this.autoLayout = options.autoLayout ?? true;
    /** @type {PositionedScene | null} */
    this.scene = null;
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
    /** @type {RendererInstance | null} */
    this.renderer = null;
    const factory = options.renderer ?? (container ? svgRenderer() : null);
    if (factory) this.renderer = factory({ container, viz: this, theme: this.theme, registry: this.registry });
    /** @type {(() => void)[]} */
    this._disconnects = [];
    /** @type {AbortController | null} */
    this._layoutAbort = null;
    /** @type {Promise<PositionedScene> | null} */
    this._layoutPromise = null;
    this._dirty = false;
    this._layoutRevision = 0;
    this._lastTick = 0;
    this._raf = 0;
    this._disposed = false;
    this.selected = null;
    this.hovered = null;
    this.graph.on('change', (ev) => {
      this.emit('change', ev);
      if (this._disposed) return;
      if (ev.structural) {
        if (this.autoLayout) this._scheduleLayout();
      } else {
        this._refreshItems();
      }
    });
    /** @type {(() => void)[]} */
    this._pluginDisposers = [];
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
   * @param {any} model
   * @returns {Promise<PositionedScene>}
   */
  async load(model) {
    if (typeof model === 'string') throw new Error('load() expects a model object. Parse DSL text first: import { parse } from "systemviz/dsl"');
    this.autoLayoutSuspended = true;
    this.graph.replace(model);
    this.autoLayoutSuspended = false;
    this._dirty = false;
    return this.relayout();
  }

  /**
   * Apply a structural event or run a batch of graph mutations.
   * @param {import('./model/graph.js').StructuralEvent | ((graph: SystemGraph) => void)} eventOrFn
   */
  update(eventOrFn) {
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
   * @param {string} nodeId
   * @param {string} op
   * @param {...any} args
   */
  op(nodeId, op, ...args) {
    const result = applyPrimitiveOp(this.graph, this.registry, nodeId, op, args);
    this.emit('op', { node: nodeId, op, args, result });
    if (result?.overflow !== undefined) {
      const dlq = result.deadLetter ?? this.graph.nodes.get(nodeId)?.['deadLetter'];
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

  /** @param {string} id */
  expand(id) {
    return this.graph.expand(id);
  }

  /** @param {string} id */
  collapse(id) {
    return this.graph.collapse(id);
  }

  /** @param {string} id */
  toggle(id) {
    return this.graph.toggle(id);
  }

  // ---------------------------------------------------------------- layout

  /**
   * Re-run the layout pipeline. A running layout is aborted.
   * @param {Partial<LayoutOptions> & Record<string, any>} [options]  merged into the viz layout options
   */
  relayout(options) {
    if (options) Object.assign(this.layoutOptions, options);
    this._dirty = false;
    this._layoutAbort?.abort();
    const ac = new AbortController();
    this._layoutAbort = ac;
    const revision = ++this._layoutRevision;
    this.hooks.onBeforeLayout?.(this.graph, /** @type {LayoutOptions} */ (this.layoutOptions));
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
        if (e?.name === 'AbortError') return /** @type {PositionedScene} */ (this.scene);
        this.emit('error', e);
        throw e;
      });
    this._layoutPromise = p;
    return p;
  }

  /** Resolves when no layout is pending. */
  async ready() {
    if (this._dirty) await this.relayout();
    else if (this._layoutPromise) await this._layoutPromise;
    return this.scene;
  }

  _scheduleLayout() {
    if (this.autoLayoutSuspended) return;
    this._dirty = true;
    queueMicrotask(() => {
      if (this._dirty && !this._disposed) this.relayout().catch(() => {});
    });
  }

  /**
   * Cheap path for item changes (push/pop/enqueue): recompute micro layouts in
   * place. A queue or stack without `capacity` grows with its items, so when
   * one changes size it needs a real relayout instead.
   */
  _refreshItems() {
    if (!this.scene) return;
    let changed = false;
    for (const n of this.scene.nodes) {
      const model = this.graph.nodes.get(n.id);
      if (!model || n.isGroup) continue;
      const kind = this.registry.getKind(model.kind);
      if (!kind.layout) continue;
      const size = computeNodeSize(model, this.registry, this.scene.options);
      const grows = kind.layout === stackMicroLayout || kind.layout === queueMicroLayout;
      if (grows && this.autoLayout && (size.width !== n.width || size.height !== n.height)) {
        this._scheduleLayout();
        return;
      }
      n.items = size.items;
      n.meta = size.meta;
      n.data = model;
      changed = true;
    }
    if (changed) this.renderer?.setScene(this.scene, { animate: true });
  }

  // --------------------------------------------------------------- traffic

  /**
   * Connect an input source (URL, spec, async iterable, function or Source).
   * Returns a disconnect function.
   * @param {any} source
   */
  connect(source) {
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
   * @param {number} [now]
   */
  tick(now = typeof performance !== 'undefined' ? performance.now() : Date.now()) {
    const dt = this._lastTick ? now - this._lastTick : 16;
    this._lastTick = now;
    const state = this.traffic.tick(now, dt);
    this.renderer?.frame(state);
    this.hooks.onFrame?.(state, this);
    this.emit('frame', state);
    return state;
  }

  _startClock() {
    const loop = (now) => {
      if (this._disposed) return;
      this.tick(now);
      this._raf = requestAnimationFrame(loop);
    };
    this._raf = requestAnimationFrame(loop);
  }

  // ----------------------------------------------------------- interaction

  /** @param {string | null} id */
  select(id) {
    this.selected = id;
    this.renderer?.select?.(id);
    this.emit('select', id);
  }

  /** @param {string | null} id */
  hover(id) {
    if (this.hovered === id) return;
    this.hovered = id;
    this.emit('hover', id);
  }

  /**
   * Point the camera at a node and push it onto the pick list (renderers with a
   * camera only; with `view picking` a click does this).
   * @param {string} id
   * @returns {string[]} the pick list
   */
  focus(id) {
    const picks = this.renderer?.pushPick?.(id) ?? [];
    this.emit('focus', { id: picks[picks.length - 1] ?? null, picks });
    return picks;
  }

  /**
   * Pop the pick list and return to the previous pick, or to the overview when
   * it is empty (Escape does this with `view picking`). `all` clears the list.
   * @param {{ all?: boolean }} [opts]
   * @returns {string[]} the pick list
   */
  unfocus(opts = {}) {
    const picks = (opts.all ? this.renderer?.clearPicks?.() : this.renderer?.popPick?.()) ?? [];
    this.emit('focus', { id: picks[picks.length - 1] ?? null, picks });
    return picks;
  }

  fit() {
    this.renderer?.fit?.();
  }

  resize() {
    this.renderer?.resize?.();
  }

  /** Layer operations (delegated to renderers that support them). */
  get layers() {
    const r = this.renderer;
    return {
      /** @param {number} [factor] */
      explode: (factor = 2) => r?.setLayerMode?.('exploded', { factor }),
      collapse: () => r?.setLayerMode?.('flat'),
      stack: () => r?.setLayerMode?.('stacked'),
      /** @param {string | null} id */
      isolate: (id) => r?.isolateLayer?.(id),
      /** @param {string} id @param {number} opacity */
      fade: (id, opacity) => r?.fadeLayer?.(id, opacity),
      reset: () => {
        r?.setLayerMode?.('stacked');
        r?.isolateLayer?.(null);
      },
    };
  }

  /**
   * Switch theme at runtime.
   * @param {string | Partial<Theme>} theme
   */
  setTheme(theme) {
    this.theme = resolveTheme(theme, this.registry.themes);
    this.traffic.theme = this.theme;
    this.renderer?.setTheme?.(this.theme);
    return this.relayout();
  }

  /** Current scene as an SVG string (any renderer). */
  toSVG() {
    if (this.renderer?.id === 'svg' && this.renderer.toString) return this.renderer.toString();
    return this.scene ? renderToString(this.scene, { theme: this.theme }) : '';
  }

  /** Free GPU resources, workers, timers and connections. */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    if (this._raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._raf);
    this._layoutAbort?.abort();
    for (const d of [...this._disconnects]) d();
    for (const d of this._pluginDisposers) d();
    this.renderer?.dispose();
    this.renderer = null;
    this.traffic.clear();
    this.traffic.clear();
    this.clear();
  }
}

/**
 * Create a visualization bound to a container element (or `null` for headless use).
 * @param {HTMLElement | null} container
 * @param {VizOptions} [options]
 */
export function createSystemViz(container, options) {
  return new SystemViz(container, options);
}

export { defaultColorizeNode };
