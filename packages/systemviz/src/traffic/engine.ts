// SPDX-License-Identifier: Apache-2.0
import { Emitter } from '../util/emitter.js';
import { Polyline, clamp, createRandom } from '../util/math.js';
import type { SystemGraph, StructuralEvent } from '../model/graph.js';
import type { Registry, EdgeKindDefinition } from '../registry.js';
import type { Theme } from '../theme.js';
import type { PositionedScene } from '../layout/scene.js';
import { createTimeScale, isLatency, sampleLatency, type TimeScale, type TimeScaleOption } from './timescale.js';

/**
 * A traversal: one message, call or operation travelling along an edge.
 * Field names follow OpenTelemetry where sensible so traces map directly.
 */
export interface Traversal {
  id?: string;
  from: string;
  to: string;
  /** explicit edge id (otherwise resolved from from/to/kind) */
  edge?: string;
  /** call | reply | publish | consume | enqueue | dequeue | push | pop | error | retry | ... */
  kind?: string;
  status?: 'ok' | 'error' | (string & {});
  /** epoch milliseconds (defaults to now) */
  ts?: number;
  /** milliseconds the operation really took; drives particle speed and wins over the edge's `latency` */
  duration?: number;
  /** bytes, drives particle size */
  size?: number;
  traceId?: string;
  /** item carried into a queue / stack */
  payload?: any;
  /** explicit particle color */
  color?: string;
  attrs?: Record<string, any>;
}

export type TrafficEvent = Traversal | StructuralEvent;

export interface Particle {
  edge: string;
  /** 0..1 along the edge */
  t: number;
  /** screen time: ms for the whole edge */
  travel: number;
  /** sim time: ms the operation really takes (event duration or edge latency), when known */
  duration?: number;
  elapsed: number;
  color: string;
  size: number;
  kind: string;
  status: string;
  reverse: boolean;
  event?: Traversal;
  pos: { x: number; y: number; z: number };
}

export interface NodeStats {
  /** decaying arrival intensity */
  heat: number;
  errorHeat: number;
  /** arrivals per second (derived from heat) */
  rate: number;
  errorRatio: number;
  count: number;
  errors: number;
  inflight: number;
  lastTs: number;
}

export interface EdgeStats {
  heat: number;
  errorHeat: number;
  rate: number;
  errorRatio: number;
  count: number;
  errors: number;
  lastTs: number;
  configuredRate?: number;
  configuredErrorRatio?: number;
  accumulator: number;
}

export interface TrafficOptions {
  mode?: 'auto' | 'event' | 'rate';
  maxParticles?: number;
  /** shortest screen time, ms */
  minTravel?: number;
  /** longest screen time, ms */
  maxTravel?: number;
  /** screen time when neither the event nor the edge says how long the operation takes, ms */
  defaultTravel?: number;
  /** how real durations map to screen time (default `'log'`) */
  timeScale?: TimeScaleOption;
  /** heat decay per second of play time */
  heatDecay?: number;
  /** events/second above which auto mode switches to rate mode */
  autoThreshold?: number;
  autoHysteresis?: number;
  logSize?: number;
  /** create edges for unroutable traversals */
  autoEdges?: boolean;
  sizeScale?: (size: number | undefined) => number;
  seed?: number;
}

/** Events emitted by the engine (`engine.on(type, fn)`). */
export type TrafficEvents = {
  structural: any;
  op: { node: string; op: string; args: any[]; event?: Traversal };
  traversal: Traversal;
  spawn: Particle;
  arrive: Particle;
  unroutable: Traversal;
  frame: TrafficState;
  mode: 'event' | 'rate';
};

export interface TrafficState {
  now: number;
  dt: number;
  particles: Particle[];
  nodeStats: Map<string, NodeStats>;
  edgeStats: Map<string, EdgeStats>;
  mode: 'event' | 'rate';
  eventsPerSecond: number;
  /**
   * `elapsed` is the play time in ms: the sum of `dt × speed` while playing. It
   * stops while paused and runs slower or faster with the speed, in live and
   * replay mode alike, so it is the clock to schedule against when particles
   * must stay in step with something else.
   */
  timeline: { mode: 'live' | 'replay'; playing: boolean; speed: number; time: number; start: number; end: number; elapsed: number };
}

/**
 * Turns traversal events into particles, node heat and primitive operations
 * on a single shared clock. Supports event mode (one particle per event),
 * rate mode (density proportional to throughput) and replay of a buffered log.
 */
export class TrafficEngine {
  _events: Emitter<TrafficEvents> = new Emitter();
  graph: SystemGraph;
  registry: Registry;
  theme: Theme;
  options: Required<TrafficOptions>;
  /** sim time (ms) to screen time (ms) */
  timeScale: TimeScale;
  particles: Particle[] = [];
  nodeStats = new Map<string, NodeStats>();
  edgeStats = new Map<string, EdgeStats>();
  log: Traversal[] = [];
  _queue: TrafficEvent[] = [];
  scene: PositionedScene | null = null;
  _polylines = new Map<string, Polyline>();
  mode: 'event' | 'rate';
  eventsPerSecond = 0;
  _inHeat = 0;
  now = 0;
  /** play time in ms: the sum of `dt × speed` while playing (see `timeline.elapsed`) */
  elapsed = 0;
  _random: () => number;
  _timeline: { mode: 'live' | 'replay'; playing: boolean; speed: number; time: number; cursor: number } = { mode: 'live', playing: true, speed: 1, time: 0, cursor: 0 };
  hooks: { onTraversal?: (ev: Traversal) => boolean | void } = {};

  constructor(options: { graph: SystemGraph; registry: Registry; theme: Theme } & TrafficOptions) {
    this.graph = options.graph;
    this.registry = options.registry;
    this.theme = options.theme;
    this.options = {
      mode: options.mode ?? 'auto',
      maxParticles: options.maxParticles ?? 5000,
      minTravel: options.minTravel ?? 350,
      maxTravel: options.maxTravel ?? 1500,
      defaultTravel: options.defaultTravel ?? 700,
      timeScale: options.timeScale ?? 'log',
      heatDecay: options.heatDecay ?? 1,
      autoThreshold: options.autoThreshold ?? 150,
      autoHysteresis: options.autoHysteresis ?? 0.6,
      logSize: options.logSize ?? 20000,
      autoEdges: options.autoEdges ?? false,
      sizeScale: options.sizeScale ?? ((size) => (size ? clamp(Math.log10(Math.max(1, size)) / 2.5, 0.6, 2.5) : 1)),
      seed: options.seed ?? 7,
    };
    this.mode = this.options.mode === 'rate' ? 'rate' : 'event';
    this.timeScale = createTimeScale(this.options.timeScale, this.options);
    this._random = createRandom(this.options.seed);
  }

  /** Subscribe to engine events. Returns an unsubscribe function. */
  on<K extends keyof TrafficEvents & string>(type: K, fn: (payload: TrafficEvents[K]) => void): () => void {
    return this._events.on(type, fn);
  }

  off<K extends keyof TrafficEvents & string>(type: K, fn: (payload: TrafficEvents[K]) => void): void {
    this._events.off(type, fn);
  }

  once<K extends keyof TrafficEvents & string>(type: K, fn: (payload: TrafficEvents[K]) => void): () => void {
    return this._events.once(type, fn);
  }

  setScene(scene: PositionedScene | null): void {
    this.scene = scene;
    this._polylines = new Map();
    if (scene) for (const e of scene.edges) this._polylines.set(e.id, new Polyline(e.points));
    this.particles = this.particles.filter((p) => this._polylines.has(p.edge));
    for (const p of this.particles) this._place(p);
  }

  /** Push one event or an array of events (traversals or structural events). */
  emit(events: TrafficEvent | TrafficEvent[]): this {
    const list = Array.isArray(events) ? events : [events];
    for (const ev of list) {
      if (!ev || typeof ev !== 'object') continue;
      if (isStructural(ev)) {
        this._queue.push(ev);
        continue;
      }
      const t = ev as Traversal;
      if (typeof t.ts !== 'number') t.ts = this._wallClock();
      this.log.push(t);
      if (this.log.length > this.options.logSize) this.log.splice(0, this.log.length - this.options.logSize);
      if (this._timeline.mode === 'live') this._queue.push(t);
    }
    return this;
  }

  /** Configure a steady rate for rate mode (metrics driven, Vizceral style). */
  setRate(edgeId: string, eventsPerSecond: number, opts: { errorRatio?: number } = {}): this {
    const s = this._edgeStats(edgeId);
    s.configuredRate = eventsPerSecond;
    if (opts.errorRatio != null) s.configuredErrorRatio = opts.errorRatio;
    if (this.options.mode === 'auto' && eventsPerSecond > 0) this._switchMode('rate');
    return this;
  }

  setMode(mode: 'auto' | 'event' | 'rate'): this {
    this.options.mode = mode;
    if (mode !== 'auto') this._switchMode(mode);
    return this;
  }

  /** Drop particles and statistics. */
  clear(): this {
    this.particles = [];
    this.nodeStats.clear();
    this.edgeStats.clear();
    this._queue = [];
    return this;
  }

  // -------------------------------------------------------------- timeline

  /** Timeline information (live vs replay). */
  get timeline(): TrafficState['timeline'] {
    const tl = this._timeline;
    return {
      mode: tl.mode,
      playing: tl.playing,
      speed: tl.speed,
      time: tl.mode === 'live' ? this.now : tl.time,
      start: this.log.length ? this.log[0].ts ?? 0 : 0,
      end: this.log.length ? this.log[this.log.length - 1].ts ?? 0 : 0,
      elapsed: this.elapsed,
    };
  }

  /** Replay the buffered log from a timestamp. */
  replay(opts: { from?: number; speed?: number } = {}): this {
    const from = opts.from ?? (this.log[0]?.ts ?? 0);
    const speed = checkSpeed(opts.speed ?? 1, 'replay');
    this._timeline = { mode: 'replay', playing: true, speed, time: from, cursor: this._cursorFor(from) };
    this.particles = [];
    this._queue = this._queue.filter((e) => 'type' in e);
    return this;
  }

  seek(ts: number): this {
    if (this._timeline.mode !== 'replay') this.replay({ from: ts });
    else {
      this._timeline.time = ts;
      this._timeline.cursor = this._cursorFor(ts);
      this.particles = [];
    }
    return this;
  }

  /** Resume the play clock (live or replay). */
  play(): this {
    this._timeline.playing = true;
    return this;
  }

  /**
   * Freeze the play clock, live or replay: particles stop where they are, heat
   * stops decaying and rate mode stops spawning. Events still arrive; their
   * particles wait at the start of the edge until `play()`.
   */
  pause(): this {
    this._timeline.playing = false;
    return this;
  }

  /**
   * Speed of the play clock, live or replay: `2` doubles, `0.25` slows to a
   * quarter, `0` freezes like `pause()`. Particles, heat decay and rate-mode
   * spawning all follow it.
   */
  setSpeed(speed: number): this {
    this._timeline.speed = checkSpeed(speed, 'setSpeed');
    return this;
  }

  /** Return to live mode. Particles are cleared; the speed is reset to `speed` (default 1). */
  live(opts: { speed?: number } = {}): this {
    const speed = checkSpeed(opts.speed ?? 1, 'live');
    this._timeline = { mode: 'live', playing: true, speed, time: this.now, cursor: this.log.length };
    this.particles = [];
    return this;
  }

  _cursorFor(ts: number): number {
    let lo = 0;
    let hi = this.log.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((this.log[mid].ts ?? 0) < ts) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  _wallClock(): number {
    return Date.now();
  }

  // ------------------------------------------------------------------ tick

  /**
   * Advance the simulation.
   * @param now  ms (performance.now() or any monotonic clock)
   * @param dt   ms since the previous tick
   */
  tick(now: number, dt: number): TrafficState {
    this.now = now;
    dt = clamp(dt, 0, 250);
    const tl = this._timeline;
    // the play clock: live and replay both advance by dt × speed while playing
    const simDt = tl.playing ? dt * tl.speed : 0;
    this.elapsed += simDt;

    // replay: feed log events whose timestamp passed
    if (tl.mode === 'replay' && simDt > 0) {
      tl.time += simDt;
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
      if (isStructural(ev)) {
        if (ev.type === 'primitive.op') this._events.emit('op', { node: ev.id, op: ev.op, args: ev.args ?? [] });
        else this._events.emit('structural', ev);
        continue;
      }
      this._handleTraversal(ev);
    }

    // advance particles
    const alive: Particle[] = [];
    for (const p of this.particles) {
      p.elapsed += simDt;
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
        s.accumulator += (rate * simDt) / 1000;
        while (s.accumulator >= 1 && this.particles.length < this.options.maxParticles) {
          s.accumulator -= 1;
          const errRatio = s.configuredErrorRatio ?? s.errorRatio;
          const isError = this._random() < errRatio;
          this._spawn(edgeId, { status: isError ? 'error' : 'ok', kind: this.scene?.edgeById.get(edgeId)?.kind ?? 'call' }, false);
        }
        if (s.accumulator > 5) s.accumulator = 0;
      }
    }

    // decay (per second of play time)
    const decay = Math.exp((-this.options.heatDecay * simDt) / 1000);
    for (const s of this.nodeStats.values()) decayStats(s, decay, this.options.heatDecay);
    for (const s of this.edgeStats.values()) decayStats(s, decay, this.options.heatDecay);

    const state = this.state(dt);
    this._events.emit('frame', state);
    return state;
  }

  /** Snapshot of the current state. */
  state(dt = 0): TrafficState {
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

  statsFor(id: string): NodeStats | undefined {
    return this.nodeStats.get(id);
  }

  // --------------------------------------------------------------- private

  _hasConfiguredRates(): boolean {
    for (const s of this.edgeStats.values()) if ((s.configuredRate ?? 0) > 0) return true;
    return false;
  }

  _switchMode(mode: 'event' | 'rate'): void {
    if (this.mode === mode) return;
    this.mode = mode;
    if (mode === 'rate') for (const s of this.edgeStats.values()) s.accumulator = 0;
    this._events.emit('mode', mode);
  }

  _nodeStats(id: string): NodeStats {
    let s = this.nodeStats.get(id);
    if (!s) {
      s = { heat: 0, errorHeat: 0, rate: 0, errorRatio: 0, count: 0, errors: 0, inflight: 0, lastTs: 0 };
      this.nodeStats.set(id, s);
    }
    return s;
  }

  _edgeStats(id: string): EdgeStats {
    let s = this.edgeStats.get(id);
    if (!s) {
      s = { heat: 0, errorHeat: 0, rate: 0, errorRatio: 0, count: 0, errors: 0, lastTs: 0, accumulator: 0 };
      this.edgeStats.set(id, s);
    }
    return s;
  }

  _handleTraversal(ev: Traversal): void {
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
    const isError = isErrorEvent(ev);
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
    this._kindOp(kindDef, ev, 'spawn');
    const visible = edge ? this._polylines.has(edge.id) : false;
    if (!edge || !visible) {
      if (!edge) this._events.emit('unroutable', ev);
      // still heat the target so hidden/collapsed traffic shows up
      this._heat(toId, isError);
      this._kindOp(kindDef, ev, 'arrive');
      return;
    }
    if (this.mode === 'event') {
      this._spawn(edge.id, ev, reverse);
    } else {
      // rate mode: particles are spawned from measured rate; apply heat immediately
      this._heat(toId, isError);
      this._kindOp(kindDef, ev, 'arrive');
    }
  }

  _spawn(edgeId: string, ev: Traversal | { status: string; kind: string }, reverse: boolean): Particle | null {
    if (this.particles.length >= this.options.maxParticles) return null;
    const sceneEdge = this.scene?.edgeById.get(edgeId);
    const style = sceneEdge?.style;
    const isError = isErrorEvent(ev);
    const duration = this._simTime(ev as Traversal, style?.latency);
    const travel = (duration != null ? this.timeScale(duration) : this.options.defaultTravel) / (style?.speed ?? 1);
    const baseColor = (ev as Traversal).color ?? (isError ? this.theme.heat.error : style?.particleColor ?? this.theme.particle.color);
    const p: Particle = {
      edge: edgeId,
      t: 0,
      travel,
      duration,
      elapsed: 0,
      color: baseColor,
      size: (style?.particleSize ?? this.theme.particle.size) * this.options.sizeScale((ev as Traversal).size),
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

  /** Sim time for one particle: the event's own duration, else the edge's latency. */
  _simTime(ev: { duration?: number }, latency: unknown): number | undefined {
    const own = ev.duration;
    if (typeof own === 'number' && Number.isFinite(own) && own >= 0) return own;
    return isLatency(latency) ? sampleLatency(latency, this._random) : undefined;
  }

  _place(p: Particle): void {
    const pl = this._polylines.get(p.edge);
    if (pl) pl.at(p.reverse ? 1 - p.t : p.t, p.pos);
  }

  _arrive(p: Particle): void {
    const sceneEdge = this.scene?.edgeById.get(p.edge);
    const toId = p.reverse ? sceneEdge?.from : sceneEdge?.to;
    const fromId = p.reverse ? sceneEdge?.to : sceneEdge?.from;
    const isError = isErrorEvent(p);
    if (fromId) {
      const fs = this._nodeStats(fromId);
      fs.inflight = Math.max(0, fs.inflight - 1);
    }
    if (toId) this._heat(toId, isError);
    const ev = p.event;
    if (ev) {
      const kindDef = this.registry.getEdgeKind(ev.kind ?? 'call');
      this._kindOp(kindDef, ev, 'arrive');
    }
    this._events.emit('arrive', p);
  }

  /** Fire the primitive ops bound to an edge kind (e.g. publish -> enqueue) at their moment: `op`, then `ops`. */
  _kindOp(kindDef: EdgeKindDefinition, ev: Traversal, at: 'spawn' | 'arrive'): void {
    if (kindDef.op && kindDef.opAt === at) this._fireOp(kindDef.op, kindDef.opTarget, ev);
    for (const o of kindDef.ops ?? []) if (o.at === at) this._fireOp(o.op, o.target, ev);
  }

  _fireOp(op: string, target: 'from' | 'to' | undefined, ev: Traversal): void {
    this._events.emit('op', { node: target === 'from' ? ev.from : ev.to, op, args: ev.payload !== undefined ? [ev.payload] : [], event: ev });
  }

  _heat(id: string, isError: boolean): void {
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

/** A finite speed of at least 0, else a RangeError naming the caller. */
function checkSpeed(speed: unknown, caller: string): number {
  if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < 0) throw new RangeError(`${caller}: speed must be a finite number >= 0, got ${String(speed)}`);
  return speed;
}

/** A structural event (`{ type, ... }`) rather than a traversal. */
function isStructural(ev: TrafficEvent): ev is StructuralEvent {
  return 'type' in ev && typeof ev.type === 'string' && !('from' in ev);
}

function isErrorEvent(ev: { status?: string; kind?: string }): boolean {
  return ev.status === 'error' || ev.kind === 'error';
}

/** Exponential heat decay; the rate estimate follows the heat. */
function decayStats(s: { heat: number; errorHeat: number; rate: number; errorRatio: number }, decay: number, heatDecay: number): void {
  s.heat *= decay;
  s.errorHeat *= decay;
  s.rate = s.heat * heatDecay;
  s.errorRatio = s.heat > 1e-6 ? clamp(s.errorHeat / s.heat, 0, 1) : 0;
}

export { defaultColorizeNode } from '../theme.js';
