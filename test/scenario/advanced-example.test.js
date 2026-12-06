import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createSystemViz, validateModel } from 'systemviz';
import { loadAdvancedScene, instanceEvents, assertNoOverlaps, clock } from '../helpers/fixtures.js';
import { createPlayout, createDriftMonitor, createQueueGuard, reconcileQueue, bindPlayout } from '../../examples/advancedsample/src/AdvancedSample/wwwroot/js/playout.js';

const scene = loadAdvancedScene();
const wiring = scene['x-pipeline'];

/** The scene with `n` ready instances in every pool, as the simulation composes it. */
function composed(n = 1) {
  const model = structuredClone(scene);
  delete model['x-pipeline'];
  const viz = createSystemViz(null, { clock: 'manual' });
  return { viz, ready: viz.load(model).then(async () => {
    for (const stage of wiring.stages) for (let i = 1; i <= n; i++) viz.traffic.emit(instanceEvents(scene, stage.id, i));
    viz.tick(16);
    await viz.ready();
    return viz.scene;
  }) };
}

describe('Blazor example scene (Data/pipeline.json)', () => {
  it('validates strictly and every x-pipeline reference resolves', () => {
    expect(validateModel(scene, { strict: true })).toEqual({ valid: true, errors: [] });
    const nodes = new Map(scene.nodes.map((n) => [n.id, n]));
    const groups = new Set(scene.groups.map((g) => g.id));
    const ports = (id) => (nodes.get(id).ports ?? []).map((p) => p.split('/')[0]);
    expect(nodes.has(wiring.feed.node) && nodes.has(wiring.feed.queue)).toBe(true);
    for (const s of wiring.stages) {
      expect(groups.has(s.pool), s.pool).toBe(true);
      expect(nodes.get(s.input)?.kind).toBe('queue');
      if (s.output) expect(nodes.get(s.output)?.kind).toBe('queue');
      expect(nodes.has(s.dependency), s.dependency).toBe(true);
      expect(ports(wiring.dlq.node)).toContain(s.dlqPort);
      expect(ports(s.input)).toContain(wiring.queuePorts.out);
    }
    expect(nodes.get(wiring.dlq.node).kind).toBe('queue');
    expect(ports(wiring.dlq.replayTo)).toContain(wiring.dlq.replayPort);
    expect(wiring.instance.ports.map((p) => p.id).sort()).toEqual(['dlq', 'in', 'out']);
  });

  it('lays the pipeline on the ground with the APIs on the raised internet layer', async () => {
    const { ready } = composed(1);
    const s = await ready;
    const at = (id) => s.nodeById.get(id) ?? s.groupById.get(id);
    const ground = s.layers.find((l) => l.id === 'ground').z;
    const internet = s.layers.find((l) => l.id === 'internet').z;
    expect(internet).toBeGreaterThan(ground);
    for (const n of s.nodes) expect(n.z, n.id).toBe(n.layer === 'internet' ? internet : ground);
    // pinned centers relative to the feed, as written in the model
    const feed = at('feed');
    for (const id of ['payments.received', 'pool-fx', 'sqlserver', 'risk-api', 'payments.dlq']) {
      const m = scene.nodes.find((n) => n.id === id) ?? scene.groups.find((g) => g.id === id);
      expect(at(id).x - feed.x, id).toBeCloseTo(m.x - 80, 6);
      expect(at(id).y - feed.y, id).toBeCloseTo(m.y - 260, 6);
    }
    assertNoOverlaps(s.nodes.filter((n) => n.layer === 'ground' && !n.parent).concat(s.groups));
  });

  it('grows a pool to eight instances around its center without moving anything else', async () => {
    const { viz, ready } = composed(1);
    const before = await ready;
    const fixed = (sc) => Object.fromEntries(sc.nodes.filter((n) => !n.parent).map((n) => [n.id, [n.x, n.y, n.z]]));
    const pool = before.groupById.get('pool-fraud');
    for (let i = 2; i <= 8; i++) viz.traffic.emit(instanceEvents(scene, 'fraud', i));
    viz.tick(32);
    const after = await viz.ready();
    const grown = after.groupById.get('pool-fraud');
    expect(grown.height).toBeGreaterThan(pool.height * 4);
    expect(grown.y).toBeCloseTo(pool.y, 6);
    expect(fixed(after)).toEqual(fixed(before));
    const workers = after.nodes.filter((n) => n.parent === 'pool-fraud');
    expect(workers.length).toBe(8);
    assertNoOverlaps(workers);
    assertNoOverlaps(after.nodes.filter((n) => n.layer === 'ground' && !n.parent).concat(after.groups));
    // and back down
    viz.traffic.emit([2, 3, 4, 5, 6, 7, 8].map((i) => ({ type: 'node.remove', id: `screener-${i}` })));
    viz.tick(48);
    const shrunk = await viz.ready();
    expect(shrunk.groupById.get('pool-fraud').height).toBeCloseTo(pool.height, 6);
    expect(fixed(shrunk)).toEqual(fixed(before));
  });

  it('keeps the layers in place while queues fill past twelve (no relayout)', async () => {
    const { viz, ready } = composed(1);
    const before = await ready;
    for (let i = 0; i < 30; i++) viz.op('payments.received', 'enqueue', `TX-${i}`);
    viz.tick(64);
    const after = await viz.ready();
    expect(after).toBe(before);
    expect(after.nodeById.get('payments.received').meta).toMatchObject({ depthCount: 30, overflow: 18 });
  });

  it('routes the traffic of one payment through every stage and into the DLQ', async () => {
    const { viz, ready } = composed(1);
    await ready;
    const c = clock(viz);
    const unroutable = [];
    viz.traffic.on('unroutable', (ev) => unroutable.push(ev));
    const hop = (from, to, kind, extra = {}) => ({ from, to, kind, duration: 300, payload: 'TX-1', ...extra });
    viz.traffic.emit([
      hop('feed', 'payments.received', 'publish'),
      hop('payments.received', 'authorizer-1', 'consume'),
      hop('authorizer-1', 'card-network-api', 'call'),
      hop('card-network-api', 'authorizer-1', 'reply'),
      hop('authorizer-1', 'authorizer-1', 'retry'),
      hop('authorizer-1', 'payments.authorized', 'publish'),
      hop('ledger-1', 'sqlserver', 'write'),
      hop('sqlserver', 'ledger-1', 'reply'),
      hop('screener-1', 'payments.dlq', 'enqueue', { status: 'error', payload: 'TX-9' }),
      hop('payments.dlq', 'dlq-replayer', 'consume', { payload: 'TX-9' }),
      hop('dlq-replayer', 'payments.received', 'publish', { payload: 'TX-9' }),
    ]);
    c.advance(2000); // the default log time scale: 300 ms on the wire is about 1 s on screen
    expect(unroutable).toEqual([]);
    expect(viz.graph.getNode('payments.authorized').items).toEqual(['TX-1']);
  });
});

describe('playout', () => {
  const batch = (epoch, now, events) => ({ type: 'batch', epoch, now, events });
  const run = (p, ms, step = 16) => {
    const out = [];
    for (let t = 0; t < ms; t += step) out.push(...p.advance(step).due);
    return out;
  };

  it('holds until a full latency is buffered, then releases events in order at their sim time', () => {
    const p = createPlayout({ latency: 200 });
    p.reset({ epoch: 1, t: 1000, speed: 1, paused: false });
    p.push(batch(1, 1100, [{ t: 1010, id: 'a' }, { t: 1050, id: 'b' }]));
    expect(run(p, 64)).toEqual([]); // 100 ms buffered: still holding
    p.push(batch(1, 1300, [{ t: 1250, id: 'c' }]));
    const due = run(p, 400);
    expect(due.map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect(p.stats.holding).toBe(false);
  });

  it('settles at the target lag with a bounded rate correction', () => {
    const p = createPlayout({ latency: 250 });
    p.reset({ epoch: 1, t: 0, speed: 2, paused: false });
    let now = 0;
    for (let frame = 0; frame < 600; frame++) {
      if (frame % 6 === 0) p.push(batch(1, now, []));
      now += 16 * 2; // the server runs at 2×
      const { rate } = p.advance(16);
      expect(rate === 0 || (rate >= 2 * 0.85 - 1e-9 && rate <= 2 * 1.15 + 1e-9)).toBe(true);
    }
    expect(p.stats.lag).toBeGreaterThan(150);
    expect(p.stats.lag).toBeLessThan(400);
  });

  it('applies speed markers at their sim time and freezes on a pause marker', () => {
    const p = createPlayout({ latency: 100 });
    p.reset({ epoch: 1, t: 0, speed: 1, paused: false });
    p.push(batch(1, 1000, [{ t: 100, type: 'sim.speed', speed: 0.5, paused: false }, { t: 400, type: 'sim.speed', speed: 0.5, paused: true }]));
    let markers = [];
    for (let i = 0; i < 200 && p.clock < 400; i++) markers.push(...p.advance(16).markers);
    expect(markers.map((m) => m.speed)).toEqual([0.5, 0.5]);
    expect(p.advance(16).rate).toBe(0);
    const clockAtPause = p.clock;
    run(p, 500);
    expect(p.clock).toBe(clockAtPause);
  });

  it('ignores batches from an older epoch and counts late events', () => {
    const p = createPlayout({ latency: 100 });
    p.reset({ epoch: 3, t: 500, speed: 1 });
    expect(p.push(batch(2, 900, [{ t: 600 }]))).toBe(false);
    expect(p.push(batch(3, 900, [{ t: 400, id: 'late' }]))).toBe(true);
    expect(p.stats.late).toBe(1);
    expect(run(p, 200).map((e) => e.id)).toEqual(['late']);
  });

  it('asks for a resync when it falls far behind', () => {
    const p = createPlayout({ latency: 100, hardResync: 1000 });
    p.reset({ epoch: 1, t: 0, speed: 1 });
    p.push(batch(1, 5000, []));
    expect(p.advance(16).resync).toBe(true);
    expect(p.advance(16).resync).toBe(false); // debounced
  });
});

describe('queue repair', () => {
  it('reconciles a queue to the expected depth: drop from the head, pad at the tail', () => {
    expect(reconcileQueue(['a', 'b', 'c'], 1)).toEqual(['c']);
    expect(reconcileQueue(['a'], 3, (i) => `p${i}`)).toEqual(['a', 'p1', 'p2']);
  });

  it('the guard takes back an item whose consume ran before it landed', async () => {
    const { viz, ready } = composed(1);
    await ready;
    const guard = createQueueGuard(viz);
    viz.op('payments.authorized', 'dequeue', 'TX-7'); // the consume overtook the publish
    viz.op('payments.authorized', 'enqueue', 'TX-8');
    viz.op('payments.authorized', 'enqueue', 'TX-7');
    expect(viz.graph.getNode('payments.authorized').items).toEqual(['TX-8']);
    expect(guard.stats.heals).toBe(1);
    guard.dispose();
  });

  it('the monitor corrects a persistent drift but not one-item noise', async () => {
    const { viz, ready } = composed(1);
    await ready;
    const monitor = createDriftMonitor(viz, { settleFrames: 1 });
    const check = (depths) => {
      monitor.checkpoint({ depths });
      monitor.tick();
    };
    for (const id of ['a', 'b', 'c']) viz.op('payments.received', 'enqueue', id);
    check({ 'payments.received': 2 });
    check({ 'payments.received': 4 }); // noise: different sign
    expect(monitor.stats.corrections).toBe(0);
    check({ 'payments.received': 5 }); // two short, twice in a row
    check({ 'payments.received': 5 });
    expect(viz.graph.getNode('payments.received').items.length).toBe(5);
    expect(monitor.stats.corrections).toBe(1);
  });
});

describe('bindPlayout', () => {
  it('loads reset models, plays batches through the library and follows the stream speed', async () => {
    const viz = createSystemViz(null, { clock: 'manual', traffic: { mode: 'event', timeScale: { mode: 'linear', factor: 1 } } });
    const c = clock(viz);
    const bound = bindPlayout(viz, { latency: 100 });
    const model = structuredClone(scene);
    delete model['x-pipeline'];
    await bound.receive({ type: 'reset', epoch: 1, t: 0, speed: 1, paused: false, model });
    expect(viz.graph.nodes.has('feed')).toBe(true);
    await bound.receive({ type: 'batch', epoch: 1, now: 600, events: [
      { t: 50, from: 'feed', to: 'payments.received', kind: 'publish', duration: 300, payload: 'TX-1' },
      { t: 100, type: 'sim.speed', speed: 0.5, paused: false },
    ] });
    c.advance(300);
    expect(viz.traffic.particles.length).toBe(1);
    c.advance(600);
    expect(viz.graph.getNode('payments.received').items).toEqual(['TX-1']);
    expect(viz.traffic.timeline.speed).toBeLessThan(0.6);
    expect(bound.stats()).toMatchObject({ unroutable: 0, guardHeals: 0, epoch: 1 });
    bound.dispose();
  });
});

describe('the recorded C# stream', () => {
  it('plays through the page playout with every edge found and the queues exact at every checkpoint', async () => {
    // recorded by GoldenStreamTests (examples/advancedsample/tests): 40 s with scaling, an outage, a replay and a purge
    const file = fileURLToPath(new URL('../../examples/advancedsample/tests/AdvancedSample.Tests/Fixtures/advanced-stream.golden.json.gz', import.meta.url));
    const messages = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8'));
    const viz = createSystemViz(null, { clock: 'manual', traffic: { mode: 'event', maxParticles: 4000, timeScale: { mode: 'linear', factor: 1 }, logSize: 2000 } });
    const errors = [];
    viz.on('error', (e) => errors.push(String(e?.message ?? e)));
    const bound = bindPlayout(viz, { latency: 250 });
    await bound.receive(messages[0]);
    // the server writes one batch per 100 ms at 1×: hand each to the page when its clock gets there
    let now = 0;
    let next = 1;
    const end = messages.at(-1).now + 2000;
    while (now < end) {
      now += 16;
      while (next < messages.length && messages[next].now <= now) await bound.receive(messages[next++]);
      viz.tick(now);
      await viz.ready(); // let a relayout land before the next frame, as requestAnimationFrame would
    }
    const stats = bound.stats();
    expect(errors).toEqual([]);
    expect(stats).toMatchObject({ unroutable: 0, guardHeals: 0, corrections: 0, maxDiff: 0, late: 0 });
    expect(stats.clock).toBeGreaterThan(messages.at(-1).now - 300);
    expect(stats.checks).toBeGreaterThan(150); // ~40 checkpoints × 5 queues were compared, not skipped
    // the pools grew and shrank, and the DLQ was replayed and purged
    expect(viz.graph.getNode('payments.dlq').items ?? []).toEqual([]);
    expect([...viz.graph.nodes.keys()].filter((id) => id.startsWith('screener-')).length).toBeGreaterThanOrEqual(1);
    bound.dispose();
  });
});

