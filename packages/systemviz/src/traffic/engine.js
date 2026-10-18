// SPDX-License-Identifier: Apache-2.0
import { Emitter } from '../util/emitter.js';
import { Polyline, clamp, createRandom } from '../util/math.js';
import { mix } from '../util/color.js';

/**
 * A traversal: one message, call or operation travelling along an edge.
 * Field names follow OpenTelemetry where sensible so traces map directly.
 *
 * @typedef {object} Traversal
 * @property {string} [id]
 * @property {string} from
 * @property {string} to
 * @property {string} [edge]  explicit edge id (otherwise resolved from from/to/kind)
 * @property {string} [kind]  call | reply | publish | consume | enqueue | dequeue | push | pop | error | retry | ...
 * @property {'ok' | 'error' | string} [status]
 * @property {number} [ts]  epoch milliseconds (defaults to now)
 * @property {number} [duration]  milliseconds, drives particle speed
 * @property {number} [size]  bytes, drives particle size
 * @property {string} [traceId]
 * @property {any} [payload]  item carried into a queue / stack
 * @property {string} [color]  explicit particle color
 * @property {Record<string, any>} [attrs]
 */

/**
 * @typedef {Traversal | import('../model/graph.js').StructuralEvent} TrafficEvent
 */

/**
 * @typedef {object} Particle
 * @property {string} edge
 * @property {number} t  0..1 along the edge
 * @property {number} travel  ms for the whole edge
 * @property {number} elapsed
 * @property {string} color
 * @property {number} size
 * @property {string} kind
 * @property {string} status
 * @property {boolean} reverse
 * @property {Traversal} [event]
 * @property {{ x: number, y: number, z: number }} pos
 */

/**
 * @typedef {object} NodeStats
 * @property {number} heat  decaying arrival intensity
 * @property {number} errorHeat
 * @property {number} rate  arrivals per second (derived from heat)
 * @property {number} errorRatio
 * @property {number} count
 * @property {number} errors
 * @property {number} inflight
 * @property {number} lastTs
 */

/**
 * @typedef {object} EdgeStats
 * @property {number} heat
 * @property {number} errorHeat
 * @property {number} rate
 * @property {number} errorRatio
 * @property {number} count
 * @property {number} errors
 * @property {number} lastTs
 * @property {number} [configuredRate]
 * @property {number} [configuredErrorRatio]
 * @property {number} accumulator
 */

/**
 * @typedef {object} TrafficOptions
 * @property {'auto' | 'event' | 'rate'} [mode]
 * @property {number} [maxParticles]
 * @property {number} [minTravel]  ms
 * @property {number} [maxTravel]  ms
 * @property {number} [defaultTravel]  ms
 * @property {number} [heatDecay]  per second
 * @property {number} [autoThreshold]  events/second above which auto mode switches to rate mode
 * @property {number} [autoHysteresis]
 * @property {number} [logSize]
 * @property {boolean} [autoEdges]  create edges for unroutable traversals
 * @property {(size: number | undefined) => number} [sizeScale]
 * @property {number} [seed]
 */

/**
 * Events emitted by the engine (`engine.on(type, fn)`).
 * @typedef {{ structural: any, op: { node: string, op: string, args: any[], event?: Traversal }, traversal: Traversal, spawn: Particle, arrive: Particle, unroutable: Traversal, frame: TrafficState, mode: 'event' | 'rate' }} TrafficEvents
 */

/**
 * @typedef {object} TrafficState
 * @property {number} now
 * @property {number} dt
 * @property {Particle[]} particles
 * @property {Map<string, NodeStats>} nodeStats
 * @property {Map<string, EdgeStats>} edgeStats
 * @property {'event' | 'rate'} mode
 * @property {number} eventsPerSecond
 * @property {{ mode: 'live' | 'replay', playing: boolean, speed: number, time: number, start: number, end: number }} timeline
 */

/**
 * Turns traversal events into particles, node heat and primitive operations
 * on a single shared clock. Supports event mode (one particle per event),
 * rate mode (density proportional to throughput) and replay of a buffered log.
 *
 */
export class TrafficEngine {
  /**
   * @param {{ graph: import('../model/graph.js').SystemGraph, registry: import('../registry.js').Registry, theme: import('../theme.js').Theme } & TrafficOptions} options
   */
  constructor(options) {
    /** @type {Emitter<TrafficEvents>} */
    this._events = new Emitter();
    this.graph = options.graph;
    this.registry = options.registry;
    this.theme = options.theme;
    /** @type {Required<TrafficOptions>} */
    this.options = {
      mode: options.mode ?? 'auto',
      maxParticles: options.maxParticles ?? 5000,
      minTravel: options.minTravel ?? 350,
      maxTravel: options.maxTravel ?? 1500,
      defaultTravel: options.defaultTravel ?? 700,
      heatDecay: options.heatDecay ?? 1,
      autoThreshold: options.autoThreshold ?? 150,
      autoHysteresis: options.autoHysteresis ?? 0.6,
      logSize: options.logSize ?? 20000,
      autoEdges: options.autoEdges ?? false,
      sizeScale: options.sizeScale ?? ((size) => (size ? clamp(Math.log10(Math.max(1, size)) / 2.5, 0.6, 2.5) : 1)),
      seed: options.seed ?? 7,
    };
    /** @type {Particle[]} */
    this.particles = [];
    /** @type {Map<string, NodeStats>} */
    this.nodeStats = new Map();
    /** @type {Map<string, EdgeStats>} */
    this.edgeStats = new Map();
    /** @type {Traversal[]} */
    this.log = [];
    /** @type {TrafficEvent[]} */
    this._queue = [];
    /** @type {import('../layout/scene.js').PositionedScene | null} */
    this.scene = null;
    /** @type {Map<string, Polyline>} */
    this._polylines = new Map();
    /** @type {'event' | 'rate'} */
    this.mode = this.options.mode === 'rate' ? 'rate' : 'event';
    this.eventsPerSecond = 0;
    this._inHeat = 0;
    this.now = 0;
    this._random = createRandom(this.options.seed);
    /** @type {{ mode: 'live' | 'replay', playing: boolean, speed: number, time: number, cursor: number }} */
    this._timeline = { mode: 'live', playing: true, speed: 1, time: 0, cursor: 0 };
    /** @type {{ onTraversal?: (ev: Traversal) => boolean | void }} */
    this.hooks = {};
  }

  /**
   * Subscribe to engine events. Returns an unsubscribe function.
   * @template {keyof TrafficEvents & string} K
   * @param {K} type
   * @param {(payload: TrafficEvents[K]) => void} fn
   */
  on(type, fn) {
    return this._events.on(type, fn);
  }

  /**
   * @template {keyof TrafficEvents & string} K
   * @param {K} type
   * @param {(payload: TrafficEvents[K]) => void} fn
   */
  off(type, fn) {
    this._events.off(type, fn);
  }

  /**
   * @template {keyof TrafficEvents & string} K
   * @param {K} type
   * @param {(payload: TrafficEvents[K]) => void} fn
   */
  once(type, fn) {
    return this._events.once(type, fn);
  }

  /** @param {import('../layout/scene.js').PositionedScene | null} scene */
  setScene(scene) {
    this.scene = scene;
    this._polylines = new Map();
    if (scene) for (const e of scene.edges) this._polylines.set(e.id, new Polyline(e.points));
    this.particles = this.particles.filter((p) => this._polylines.has(p.edge));
    for (const p of this.particles) this._place(p);
  }

  /**
   * Push one event or an array of events (traversals or structural events).
   * @param {TrafficEvent | TrafficEvent[]} events
   */
  emit(events) {
    const list = Array.isArray(events) ? events : [events];
    for (const ev of list) {
      if (!ev || typeof ev !== 'object') continue;
      if ('type' in ev && typeof ev.type === 'string' && !('from' in ev)) {
        this._queue.push(ev);
        continue;
      }
      const t = /** @type {Traversal} */ (ev);
      if (typeof t.ts !== 'number') t.ts = this._wallClock();
      this.log.push(t);
      if (this.log.length > this.options.logSize) this.log.splice(0, this.log.length - this.options.logSize);
      if (this._timeline.mode === 'live') this._queue.push(t);
    }
    return this;
  }

  /**
   * Configure a steady rate for rate mode (metrics driven, Vizceral style).
   * @param {string} edgeId
   * @param {number} eventsPerSecond
   * @param {{ errorRatio?: number }} [opts]
   */
  setRate(edgeId, eventsPerSecond, opts = {}) {
    const s = this._edgeStats(edgeId);
    s.configuredRate = eventsPerSecond;
    if (opts.errorRatio != null) s.configuredErrorRatio = opts.errorRatio;
    if (this.options.mode === 'auto' && eventsPerSecond > 0) this._switchMode('rate');
    return this;
  }

  /** @param {'auto' | 'event' | 'rate'} mode */
  setMode(mode) {
    this.options.mode = mode;
    if (mode !== 'auto') this._switchMode(mode);
    return this;
  }

  /** Drop particles and statistics. */
  clear() {
    this.particles = [];
    this.nodeStats.clear();
    this.edgeStats.clear();
    this._queue = [];
    return this;
  }

  // -------------------------------------------------------------- timeline

  /** Timeline information (live vs replay). */
  get timeline() {
    const tl = this._timeline;
    return {
      mode: tl.mode,
      playing: tl.playing,
      speed: tl.speed,
      time: tl.mode === 'live' ? this.now : tl.time,
      start: this.log.length ? this.log[0].ts ?? 0 : 0,
      end: this.log.length ? this.log[this.log.length - 1].ts ?? 0 : 0,
    };
  }

  /**
   * Replay the buffered log from a timestamp.
   * @param {{ from?: number, speed?: number }} [opts]
   */
  replay(opts = {}) {
    const from = opts.from ?? (this.log[0]?.ts ?? 0);
    this._timeline = { mode: 'replay', playing: true, speed: opts.speed ?? 1, time: from, cursor: this._cursorFor(from) };
    this.particles = [];
    this._queue = this._queue.filter((e) => 'type' in e);
    return this;
  }

  /** @param {number} ts */
  seek(ts) {
    if (this._timeline.mode !== 'replay') this.replay({ from: ts });
    else {
      this._timeline.time = ts;
      this._timeline.cursor = this._cursorFor(ts);
      this.particles = [];
    }
    return this;
  }

  play() {
    this._timeline.playing = true;
    return this;
  }

  pause() {
    this._timeline.playing = false;
    return this;
  }

  /** @param {number} speed */
  setSpeed(speed) {
    this._timeline.speed = speed;
    return this;
  }

  /** Return to live mode. */
  live() {
    this._timeline = { mode: 'live', playing: true, speed: 1, time: this.now, cursor: this.log.length };
    this.particles = [];
    return this;
  }

  /** @param {number} ts */
  _cursorFor(ts) {
    let lo = 0;
    let hi = this.log.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.log[mid].ts ?? 0) < ts) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  _wallClock() {
    return typeof performance !== 'undefined' && this.now ? Date.now() : Date.now();
  }

  // ------------------------------------------------------------------ tick

  /**
   * Advance the simulation.
   * @param {number} now  ms (performance.now() or any monotonic clock)
   * @param {number} dt   ms since the previous tick
   * @returns {TrafficState}
   */
  tick(now, dt) {
    this.now = now;
    dt = clamp(dt, 0, 250);
    const tl = this._timeline;

    // replay: feed log events whose timestamp passed
    if (tl.mode === 'replay' && tl.playing) {
      tl.time += dt * tl.speed;
      while (tl.cursor < this.log.length && (this.log[tl.cursor].ts ?? 0) <= tl.time) {
        this._queue.push(this.log[tl.cursor]);
        tl.cursor++;
      }
    }

    // incoming rate + auto mode
    const incoming = this._queue.length;
    this._inHeat = this._inHeat * Math.exp(-dt / 1000) + incoming;
    this.eventsPerSecond = this._inHeat;
    if (this.options.mode === 'auto') {
      if (this.mode === 'event' && this.eventsPerSecond > this.options.autoThreshold) this._switchMode('rate');
      else if (this.mode === 'rate' && this.eventsPerSecond < this.options.autoThreshold * this.options.autoHysteresis && !this._hasConfiguredRates()) this._switchMode('event');
    }

    // process queued events
    const queue = this._queue;
    this._queue = [];
    for (const ev of queue) {
      if ('type' in ev && typeof ev.type === 'string' && !('from' in ev)) {
        if (ev.type === 'primitive.op') this._events.emit('op', { node: ev.id, op: ev.op, args: ev.args ?? [] });
        else this._events.emit('structural', ev);
        continue;
      }
      this._handleTraversal(/** @type {Traversal} */ (ev));
    }

    // advance particles
    const speed = tl.mode === 'replay' ? tl.speed : 1;
    const alive = [];
    for (const p of this.particles) {
      p.elapsed += dt * speed;
      p.t = p.elapsed / p.travel;
      if (p.t >= 1) {
        p.t = 1;
        this._arrive(p);
        continue;
      }
      this._place(p);
      alive.push(p);
    }
    this.particles = alive;

    // rate mode spawning
    if (this.mode === 'rate') {
      for (const [edgeId, s] of this.edgeStats) {
        const rate = s.configuredRate ?? s.rate;
        if (!(rate > 0) || !this._polylines.has(edgeId)) continue;
        s.accumulator += (rate * dt * speed) / 1000;
        while (s.accumulator >= 1 && this.particles.length < this.options.maxParticles) {
          s.accumulator -= 1;
          const errRatio = s.configuredErrorRatio ?? s.errorRatio;
          const isError = this._random() < errRatio;
          this._spawn(edgeId, { status: isError ? 'error' : 'ok', kind: this.scene?.edgeById.get(edgeId)?.kind ?? 'call' }, false);
        }
        if (s.accumulator > 5) s.accumulator = 0;
      }
    }

    // decay
    const decay = Math.exp((-this.options.heatDecay * dt) / 1000);
    for (const s of this.nodeStats.values()) {
      s.heat *= decay;
      s.errorHeat *= decay;
      s.rate = s.heat * this.options.heatDecay;
      s.errorRatio = s.heat > 1e-6 ? clamp(s.errorHeat / s.heat, 0, 1) : 0;
    }
    for (const s of this.edgeStats.values()) {
      s.heat *= decay;
      s.errorHeat *= decay;
      s.rate = s.heat * this.options.heatDecay;
      s.errorRatio = s.heat > 1e-6 ? clamp(s.errorHeat / s.heat, 0, 1) : 0;
    }

    const state = this.state(dt);
    this._events.emit('frame', state);
    return state;
  }

  /**
   * Snapshot of the current state.
   * @param {number} [dt]
   * @returns {TrafficState}
   */
  state(dt = 0) {
    return {
      now: this.now,
      dt,
      particles: this.particles,
      nodeStats: this.nodeStats,
      edgeStats: this.edgeStats,
      mode: this.mode,
      eventsPerSecond: this.eventsPerSecond,
      timeline: this.timeline,
    };
  }

  /** @param {string} id */
  statsFor(id) {
    return this.nodeStats.get(id);
  }

  // --------------------------------------------------------------- private

  _hasConfiguredRates() {
    for (const s of this.edgeStats.values()) if ((s.configuredRate ?? 0) > 0) return true;
    return false;
  }

  /** @param {'event' | 'rate'} mode */
  _switchMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode === 'rate') for (const s of this.edgeStats.values()) s.accumulator = 0;
    this._events.emit('mode', mode);
  }

  /** @param {string} id */
  _nodeStats(id) {
    let s = this.nodeStats.get(id);
    if (!s) {
      s = { heat: 0, errorHeat: 0, rate: 0, errorRatio: 0, count: 0, errors: 0, inflight: 0, lastTs: 0 };
      this.nodeStats.set(id, s);
    }
    return s;
  }

  /** @param {string} id */
  _edgeStats(id) {
    let s = this.edgeStats.get(id);
    if (!s) {
      s = { heat: 0, errorHeat: 0, rate: 0, errorRatio: 0, count: 0, errors: 0, lastTs: 0, accumulator: 0 };
      this.edgeStats.set(id, s);
    }
    return s;
  }

  /** @param {Traversal} ev */
  _handleTraversal(ev) {
    if (this.hooks.onTraversal?.(ev) === false) return;
    ev.kind ??= 'call';
    ev.status ??= 'ok';
    this._events.emit('traversal', ev);
    const graph = this.graph;
    let edge = ev.edge ? graph.edges.get(ev.edge) : graph.findEdge(ev.from, ev.to, ev.kind);
    // a bidirectional edge matched the other way round travels in reverse
    let reverse = Boolean(edge && edge.from !== edge.to && edge.from === ev.to && edge.to === ev.from);
    if (!edge) {
      const back = graph.findEdge(ev.to, ev.from, ev.kind);
      if (back && (back.bidirectional || ev.kind === 'reply')) {
        edge = back;
        reverse = true;
      }
    }
    if (!edge && this.options.autoEdges && graph.has(ev.from) && graph.has(ev.to)) {
      this._events.emit('structural', { type: 'edge.add', edge: { from: ev.from, to: ev.to, kind: ev.kind } });
    }
    const isError = ev.status === 'error' || ev.kind === 'error';
    // source statistics
    const fromId = graph.visibleId(ev.from);
    const toId = graph.visibleId(ev.to);
    const fs = this._nodeStats(fromId);
    fs.count++;
    fs.lastTs = ev.ts ?? this.now;
    if (edge) {
      const es = this._edgeStats(edge.id);
      es.count++;
      es.heat += 1;
      if (isError) {
        es.errors++;
        es.errorHeat += 1;
      }
      es.lastTs = ev.ts ?? this.now;
    }
    const kindDef = this.registry.getEdgeKind(ev.kind);
    if (kindDef.op && kindDef.opAt === 'spawn') {
      const target = kindDef.opTarget === 'from' ? ev.from : ev.to;
      this._events.emit('op', { node: target, op: kindDef.op, args: ev.payload !== undefined ? [ev.payload] : [], event: ev });
    }
    const visible = edge ? this._polylines.has(edge.id) : false;
    if (!edge || !visible) {
      if (!edge) this._events.emit('unroutable', ev);
      // still heat the target so hidden/collapsed traffic shows up
      this._heat(toId, isError);
      if (kindDef.op && kindDef.opAt === 'arrive') {
        const target = kindDef.opTarget === 'from' ? ev.from : ev.to;
        this._events.emit('op', { node: target, op: kindDef.op, args: ev.payload !== undefined ? [ev.payload] : [], event: ev });
      }
      return;
    }
    if (this.mode === 'event') {
      this._spawn(edge.id, ev, reverse);
    } else {
      // rate mode: particles are spawned from measured rate; apply heat immediately
      this._heat(toId, isError);
      if (kindDef.op && kindDef.opAt === 'arrive') {
        const target = kindDef.opTarget === 'from' ? ev.from : ev.to;
        this._events.emit('op', { node: target, op: kindDef.op, args: ev.payload !== undefined ? [ev.payload] : [], event: ev });
      }
    }
  }

  /**
   * @param {string} edgeId
   * @param {Traversal | { status: string, kind: string }} ev
   * @param {boolean} reverse
   */
  _spawn(edgeId, ev, reverse) {
    if (this.particles.length >= this.options.maxParticles) return null;
    const sceneEdge = this.scene?.edgeById.get(edgeId);
    const style = sceneEdge?.style;
    const isError = ev.status === 'error' || ev.kind === 'error';
    const duration = /** @type {Traversal} */ (ev).duration;
    const travel = (duration != null ? clamp(duration, this.options.minTravel, this.options.maxTravel) : this.options.defaultTravel) / (style?.speed ?? 1);
    const baseColor = /** @type {Traversal} */ (ev).color ?? (isError ? this.theme.heat.error : style?.particleColor ?? this.theme.particle.color);
    /** @type {Particle} */
    const p = {
      edge: edgeId,
      t: 0,
      travel,
      elapsed: 0,
      color: baseColor,
      size: (style?.particleSize ?? this.theme.particle.size) * this.options.sizeScale(/** @type {Traversal} */ (ev).size),
      kind: ev.kind ?? 'call',
      status: ev.status ?? 'ok',
      reverse,
      event: 'from' in ev ? ev : undefined,
      pos: { x: 0, y: 0, z: 0 },
    };
    this._place(p);
    this.particles.push(p);
    const fromId = reverse ? sceneEdge?.to : sceneEdge?.from;
    if (fromId) this._nodeStats(fromId).inflight++;
    this._events.emit('spawn', p);
    return p;
  }

  /** @param {Particle} p */
  _place(p) {
    const pl = this._polylines.get(p.edge);
    if (pl) pl.at(p.reverse ? 1 - p.t : p.t, p.pos);
  }

  /** @param {Particle} p */
  _arrive(p) {
    const sceneEdge = this.scene?.edgeById.get(p.edge);
    const toId = p.reverse ? sceneEdge?.from : sceneEdge?.to;
    const fromId = p.reverse ? sceneEdge?.to : sceneEdge?.from;
    const isError = p.status === 'error' || p.kind === 'error';
    if (fromId) {
      const fs = this._nodeStats(fromId);
      fs.inflight = Math.max(0, fs.inflight - 1);
    }
    if (toId) this._heat(toId, isError);
    const ev = p.event;
    if (ev) {
      const kindDef = this.registry.getEdgeKind(ev.kind ?? 'call');
      if (kindDef.op && kindDef.opAt === 'arrive') {
        const target = kindDef.opTarget === 'from' ? ev.from : ev.to;
        this._events.emit('op', { node: target, op: kindDef.op, args: ev.payload !== undefined ? [ev.payload] : [], event: ev });
      }
    }
    this._events.emit('arrive', p);
  }

  /** @param {string} id @param {boolean} isError */
  _heat(id, isError) {
    const s = this._nodeStats(id);
    s.heat += 1;
    s.count++;
    s.lastTs = this.now;
    if (isError) {
      s.errorHeat += 1;
      s.errors++;
    }
  }
}

/**
 * Default node colorization: base color warms up with request rate and turns
 * towards the error color with the error ratio.
 * @param {import('../layout/scene.js').PositionedNode} node
 * @param {NodeStats | undefined} stats
 * @param {import('../theme.js').Theme} theme
 * @returns {string}
 */
export function defaultColorizeNode(node, stats, theme) {
  const base = node.style.color;
  if (!stats) return base;
  const hot = clamp(stats.heat / theme.heat.scale, 0, 1);
  let c = hot > 0.001 ? mix(base, theme.heat.hot, hot * 0.85) : base;
  if (stats.errorRatio > 0.001) c = mix(c, theme.heat.error, clamp(stats.errorRatio, 0, 1) * 0.9);
  return c;
}
