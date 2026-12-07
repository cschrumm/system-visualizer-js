// Playout of the simulation stream: the server sends batches of events stamped with
// their sim time `t` (ms); the page applies each one when its own clock reaches `t`,
// a fixed latency behind the server, so particles start in the right order and at the
// right moments however the batches were cut. The clock advances in lockstep with the
// systemviz traffic engine: both move by the frame's dt × the same rate.
//
// Pure ES module (no DOM, no SystemViz global), so the root vitest suite can import it.

/**
 * The playout clock and its queue of events.
 *
 * - `push(batch)` queues `{ type: 'batch', epoch, now, events }` (events sorted by `t`).
 * - `reset({ t, speed, paused, epoch })` restarts the clock at a model snapshot.
 * - `advance(dt)` moves the clock by `dt × rate`, returns the events now due (in
 *   order), the markers met on the way, and the rate for the next frame:
 *   `speed × correction`, where the correction (±15 %) keeps the lag behind the
 *   server at `latency` real ms, and 0 while holding (pre-roll after a start, a
 *   resume or a hiccup, until a full latency is buffered) or paused.
 *
 * `sim.speed` markers change the speed at their sim time; `sim.checkpoint`
 * markers are handed back for the drift monitor. Neither reaches the library.
 */
export function createPlayout(options = {}) {
  const latency = options.latency ?? 250;
  const maxCorrection = options.maxCorrection ?? 0.15;
  const tau = options.tau ?? 1500;
  const hardResync = options.hardResync ?? 2500;
  const resyncInterval = options.resyncInterval ?? 5000;

  let epoch = -1;
  let clock = 0;
  let speed = 1;
  let paused = false;
  let rate = 0;
  let holding = true;
  let queue = [];
  // the server's sim time at its last batch, its rate then, and when that batch arrived (page ms)
  let head = 0;
  let headRate = 1;
  let headAt = 0;
  let realNow = 0;
  let lastResync = -Infinity;
  // the speed state at the end of the queue: what the server runs at now
  let tailSpeed = 1;
  let tailPaused = false;
  // release order, stamped on every event and marker: ties at one sim time keep the stream's order
  let seq = 0;
  const stats = { released: 0, late: 0, resyncs: 0, lag: 0, rate: 0, holding: true, pending: 0 };

  /** Real ms between the clock and the server's estimated sim time, segment by segment at each speed. */
  function lag() {
    const serverNow = head + Math.max(0, realNow - headAt) * headRate;
    let ms = 0;
    let t = clock;
    let s = paused ? 0 : speed;
    for (const ev of queue) {
      if (ev.type !== 'sim.speed') continue;
      if (ev.t > serverNow) break;
      if (ev.t > t && s > 0) ms += (ev.t - t) / s;
      t = Math.max(t, ev.t);
      s = ev.paused ? 0 : ev.speed;
    }
    if (serverNow > t && s > 0) ms += (serverNow - t) / s;
    return ms;
  }

  return {
    get epoch() {
      return epoch;
    },
    get clock() {
      return clock;
    },
    get rate() {
      return rate;
    },
    stats,

    reset(snapshot) {
      epoch = snapshot.epoch ?? epoch + 1;
      clock = snapshot.t ?? 0;
      speed = tailSpeed = snapshot.speed ?? 1;
      paused = tailPaused = Boolean(snapshot.paused);
      queue = [];
      head = clock;
      headRate = paused ? 0 : speed;
      headAt = realNow;
      holding = true;
      rate = 0;
      stats.pending = 0;
    },

    push(batch) {
      if (!batch || batch.epoch !== epoch) return false;
      for (const ev of batch.events ?? []) {
        if (typeof ev.t !== 'number') continue;
        if (ev.t < clock) stats.late++;
        queue.push(ev);
        if (ev.type === 'sim.speed') {
          tailSpeed = ev.speed;
          tailPaused = Boolean(ev.paused);
        }
      }
      if (typeof batch.now === 'number' && batch.now >= head) {
        head = batch.now;
        headAt = realNow;
        headRate = tailPaused ? 0 : tailSpeed;
      }
      stats.pending = queue.length;
      return true;
    },

    advance(dt) {
      realNow += dt;
      clock += dt * rate;
      const due = [];
      const markers = [];
      let i = 0;
      for (; i < queue.length && queue[i].t <= clock; i++) {
        const ev = queue[i];
        ev.seq = ++seq;
        if (ev.type === 'sim.speed') {
          speed = ev.speed;
          paused = Boolean(ev.paused);
          markers.push(ev);
        } else if (ev.type === 'sim.checkpoint') markers.push(ev);
        else due.push(ev);
      }
      if (i) queue = queue.slice(i);
      stats.released += due.length;
      stats.pending = queue.length;

      const behind = lag();
      // a paused server sends nothing new: play out what is buffered, up to its pause marker
      const serverRunning = headRate > 0;
      if (holding && (behind >= latency || !serverRunning)) holding = false;
      else if (!holding && behind < latency / 4 && !paused && serverRunning) holding = true;
      const correction = Math.min(1 + maxCorrection, Math.max(1 - maxCorrection, 1 + (behind - latency) / tau));
      rate = holding || paused ? 0 : speed * correction;
      let resync = false;
      if (behind > hardResync && realNow - lastResync > resyncInterval) {
        lastResync = realNow;
        stats.resyncs++;
        resync = true;
      }
      stats.lag = behind;
      stats.rate = rate;
      stats.holding = holding;
      return { due, markers, rate, resync };
    },
  };
}

/**
 * Exact repair for the one way a visual queue can drift: a consume (or the departure
 * of a move) that leaves an empty queue, because its message's particle has not landed
 * yet. The message id is remembered, and when its enqueue lands it is taken straight
 * back out.
 */
export function createQueueGuard(viz, options = {}) {
  const tombstones = new Map();
  const stats = { heals: 0 };
  const off = viz.on('op', ({ node, op, args, result }) => {
    const id = args?.[0] == null ? null : String(typeof args[0] === 'object' ? args[0].id : args[0]);
    if (id == null) return;
    if ((op === 'dequeue' || op === 'consume') && result && result.dequeued === undefined) {
      if (!tombstones.has(node)) tombstones.set(node, new Set());
      tombstones.get(node).add(id);
      return;
    }
    if (op === 'enqueue' && tombstones.get(node)?.delete(id)) {
      const items = viz.graph.getNode(node)?.items ?? [];
      const at = items.findLastIndex((it) => String(typeof it === 'object' ? it.id : it) === id);
      if (at < 0) return;
      viz.update({ type: 'node.update', id: node, patch: { items: items.filter((_, j) => j !== at) } });
      stats.heals++;
      options.onHeal?.(node);
    }
  });
  return {
    stats,
    reset() {
      tombstones.clear();
    },
    dispose() {
      off();
    },
  };
}

/**
 * The visual queue resized to `expected` items: extra ones leave from the head
 * (the oldest), missing ones are padded at the tail.
 */
export function reconcileQueue(items, expected, makeId = (i) => `~pad-${i}`) {
  if (items.length > expected) return items.slice(items.length - expected);
  const out = [...items];
  for (let i = items.length; i < expected; i++) out.push(makeId(i));
  return out;
}

/**
 * Traversal kinds that put an item into their target queue when the particle lands, and that take
 * one out of their source queue when it leaves. A `move` (a DLQ sending a message back to its
 * queue) does both.
 */
const ENQUEUE_KINDS = new Set(['publish', 'enqueue', 'move']);
const DEQUEUE_KINDS = new Set(['consume', 'dequeue', 'move']);

/**
 * Safety net behind the playout and the guard: compares the visual queue depths
 * with the depths in the stream's `sim.checkpoint` markers, exactly. Every queue
 * operation a particle causes is logged with its sim time (a departure at the
 * event's `t`, an arrival at `t + duration`), so a few frames after a checkpoint
 * the monitor can rebuild what each queue held at the checkpoint's own time.
 * Frame timing then cancels out, and any difference is real drift. Ties follow
 * the stream: an arrival at the checkpoint's time counts before it, a departure
 * released after the marker counts after it. A queue is corrected when the
 * same-signed difference shows on `confirmations` checkpoints in a row; it is
 * skipped for checkpoints older than its last correction, guard repair or purge,
 * whose effect the log cannot place in time, and for a moment after a reset (the
 * reset model already holds the messages still in flight).
 *
 * @param viz  a SystemViz
 * @param options  `clock` (the playout clock, sim ms), `confirmations`, `settleFrames`
 */
export function createDriftMonitor(viz, options = {}) {
  const confirmations = options.confirmations ?? 2;
  const settleFrames = options.settleFrames ?? 3;
  const clock = options.clock ?? (() => Infinity);
  let pending = [];
  const streaks = new Map();
  /** queue id -> [{ t, seq, delta }] in the order they happened */
  const ops = new Map();
  /** queue id -> playout clock of the last change the log cannot date */
  const touched = new Map();
  /** checkpoints up to this sim time are not compared (just after a reset) */
  let quietUntil = -Infinity;
  let pad = 0;
  const stats = { checks: 0, corrections: 0, maxDiff: 0, lastDiff: 0 };

  const log = (queue, t, seq, delta) => {
    if (!ops.has(queue)) ops.set(queue, []);
    ops.get(queue).push({ t, seq, delta });
  };
  // sim times live on a 0.1 ms grid; snap sums so float noise cannot cross a checkpoint
  const snap = (ms) => Math.round(ms * 10) / 10;
  const offSpawn = viz.traffic.on('spawn', (p) => {
    const ev = p.event;
    if (ev && typeof ev.t === 'number' && DEQUEUE_KINDS.has(ev.kind)) log(ev.from, ev.t, ev.seq ?? 0, -1);
  });
  const offArrive = viz.traffic.on('arrive', (p) => {
    const ev = p.event;
    if (ev && typeof ev.t === 'number' && ENQUEUE_KINDS.has(ev.kind)) log(ev.to, snap(ev.t + (p.duration ?? ev.duration ?? 0)), Infinity, +1);
  });
  const offOp = viz.on('op', ({ node, op }) => {
    if (op === 'clear') touched.set(node, clock());
  });

  /**
   * The depth the queue had at the checkpoint (sim time `t`, release order `seq`):
   * undo the logged operations dated after it. Arrivals log `seq` Infinity, so one
   * landing exactly at `t` counts before the checkpoint.
   */
  function depthAt(id, t, seq, now) {
    let depth = now;
    for (const op of ops.get(id) ?? []) if (op.t > t || (op.t === t && op.seq !== Infinity && op.seq > seq)) depth -= op.delta;
    return depth;
  }

  function evaluate(t, seq, depths) {
    if (t <= quietUntil) return;
    let worst = 0;
    for (const [id, expected] of Object.entries(depths)) {
      const node = viz.graph.getNode(id);
      if (!node) continue;
      if ((touched.get(id) ?? -Infinity) >= t) {
        streaks.delete(id);
        continue;
      }
      const items = node.items ?? [];
      const diff = depthAt(id, t, seq, items.length) - expected;
      stats.checks++;
      worst = Math.max(worst, Math.abs(diff));
      const sign = Math.sign(diff);
      if (!sign) {
        streaks.delete(id);
        continue;
      }
      const s = streaks.get(id);
      const count = s && s.sign === sign ? s.count + 1 : 1;
      streaks.set(id, { sign, count });
      if (count >= confirmations) {
        viz.update({ type: 'node.update', id, patch: { items: reconcileQueue(items, items.length - diff, () => `~pad-${++pad}`) } });
        touched.set(id, clock());
        streaks.delete(id);
        stats.corrections++;
      }
    }
    // operations older than this checkpoint can no longer matter
    for (const list of ops.values()) {
      let i = 0;
      while (i < list.length && list[i].t <= t - 2000) i++;
      if (i) list.splice(0, i);
    }
    stats.lastDiff = worst;
    stats.maxDiff = Math.max(stats.maxDiff, worst);
  }

  return {
    stats,
    checkpoint(marker) {
      pending.push({ t: marker.t, seq: marker.seq ?? Infinity, depths: marker.depths ?? {}, frames: settleFrames });
    },
    /** A change made outside the traffic (a guard repair): checkpoints before now cannot be compared on this queue. */
    touch(id) {
      touched.set(id, clock());
    },
    tick() {
      if (!pending.length) return;
      for (const p of pending) p.frames--;
      const ready = pending.filter((p) => p.frames <= 0);
      pending = pending.filter((p) => p.frames > 0);
      for (const p of ready) evaluate(p.t, p.seq, p.depths);
    },
    /** Forget everything; checkpoints within `grace` sim ms of `t` are not compared. */
    reset(t = -Infinity, grace = 1000) {
      pending = [];
      streaks.clear();
      ops.clear();
      touched.clear();
      quietUntil = t + grace;
    },
    dispose() {
      offSpawn();
      offArrive();
      offOp();
    },
  };
}

/**
 * Wire a playout to a visualization: events reach the library through
 * `viz.connect`, each frame advances the playout by the engine's own dt and
 * sets the engine's speed to the playout rate, and `reset` messages reload the
 * model (fitting the camera only the first time).
 *
 * @param viz  a SystemViz
 * @param options  `latency`, `onResync(reason)`, and playout tuning
 * @returns `{ receive(message | message[]), stats(), dispose() }`
 */
export function bindPlayout(viz, options = {}) {
  const playout = createPlayout(options);
  const monitor = createDriftMonitor(viz, { ...options, clock: () => playout.clock });
  const guard = createQueueGuard(viz, { onHeal: (id) => monitor.touch(id) });
  let sink = null;
  const disconnect = viz.connect((s) => {
    sink = s;
    return () => {
      sink = null;
    };
  });
  let loading = false;
  let loaded = false;
  let unroutable = 0;
  const offUnroutable = viz.traffic.on('unroutable', () => unroutable++);

  const offFrame = viz.on('frame', (state) => {
    if (loading || !loaded) return;
    const { due, markers, rate, resync } = playout.advance(state.dt);
    if (due.length) sink?.emit(due);
    for (const m of markers) if (m.type === 'sim.checkpoint') monitor.checkpoint(m);
    monitor.tick();
    viz.traffic.setSpeed(rate);
    if (resync) options.onResync?.('lag');
  });

  async function receive(message) {
    for (const m of Array.isArray(message) ? message : [message]) {
      if (!m || typeof m !== 'object') continue;
      if (m.type === 'reset') {
        loading = true;
        try {
          viz.traffic.clear();
          viz.traffic.setSpeed(0);
          guard.reset();
          monitor.reset(m.t ?? 0);
          await viz.load(m.model);
          if (!loaded) viz.fit();
          playout.reset(m);
          loaded = true;
        } finally {
          loading = false;
        }
      } else if (m.type === 'batch') playout.push(m);
    }
  }

  return {
    receive,
    playout,
    stats() {
      return {
        ...playout.stats,
        clock: playout.clock,
        epoch: playout.epoch,
        guardHeals: guard.stats.heals,
        checks: monitor.stats.checks,
        corrections: monitor.stats.corrections,
        maxDiff: monitor.stats.maxDiff,
        lastDiff: monitor.stats.lastDiff,
        unroutable,
      };
    },
    dispose() {
      offFrame();
      offUnroutable();
      guard.dispose();
      monitor.dispose();
      disconnect();
    },
  };
}
