import { describe, it, expect } from 'vitest';
import { createSystemViz, defaultColorizeNode, lightTheme } from 'systemviz';
import { clock } from '../helpers/fixtures.js';

const model = {
  nodes: [
    { id: 'api', kind: 'service' },
    { id: 'orders', kind: 'queue', capacity: 2, deadLetter: 'dlq' },
    { id: 'dlq', kind: 'queue', capacity: 10 },
    { id: 'worker', kind: 'service' },
    { id: 'topic', kind: 'topic' },
    { id: 'sub1', kind: 'service' },
    { id: 'sub2', kind: 'service' },
    { id: 'frames', kind: 'stack' },
  ],
  edges: [
    { from: 'api', to: 'orders', kind: 'publish' },
    { from: 'orders', to: 'worker', kind: 'consume' },
    { from: 'orders', to: 'dlq', kind: 'enqueue' },
    { from: 'api', to: 'topic', kind: 'publish' },
    { from: 'topic', to: 'sub1', kind: 'consume' },
    { from: 'topic', to: 'sub2', kind: 'consume' },
    { from: 'worker', to: 'frames', kind: 'push' },
    { from: 'frames', to: 'worker', kind: 'pop' },
  ],
};

async function setup(traffic = {}) {
  const viz = createSystemViz(null, { clock: 'manual', traffic });
  await viz.load(model);
  return { viz, advance: clock(viz).advance };
}

describe('traffic engine: primitives, modes and hooks', () => {
  it('spawns a particle per event and moves it along the edge', async () => {
    const { viz, advance } = await setup();
    viz.traffic.emit({ from: 'api', to: 'orders', kind: 'publish', duration: 500 });
    advance(16);
    expect(viz.traffic.particles.length).toBe(1);
    const p = viz.traffic.particles[0];
    const start = { ...p.pos };
    advance(400);
    expect(p.t).toBeGreaterThan(0.3);
    expect(p.pos.x !== start.x || p.pos.y !== start.y).toBe(true);
    advance(800);
    expect(viz.traffic.particles.length).toBe(0);
  });
  it('heats nodes on arrival and decays', async () => {
    const { viz, advance } = await setup();
    viz.traffic.emit({ from: 'api', to: 'orders', kind: 'publish' });
    advance(16);
    expect(viz.traffic.nodeStats.get('orders')).toBeUndefined();
    advance(800);
    const s = viz.traffic.nodeStats.get('orders');
    expect(s.count).toBe(1);
    const heat = s.heat;
    advance(1000);
    expect(viz.traffic.nodeStats.get('orders').heat).toBeLessThan(heat);
    expect(defaultColorizeNode(viz.scene.nodeById.get('orders'), s, lightTheme)).not.toBe(viz.scene.nodeById.get('orders').style.color);
  });
  it('runs queue ops on arrival/departure and overflows to the dead-letter queue', async () => {
    const { viz, advance } = await setup();
    for (let i = 0; i < 3; i++) viz.traffic.emit({ from: 'api', to: 'orders', kind: 'publish', payload: `m${i}` });
    advance(900);
    expect(viz.graph.nodes.get('orders').items).toEqual(['m0', 'm1']);
    advance(900);
    expect(viz.graph.nodes.get('dlq').items).toEqual(['m2']);
    viz.traffic.emit({ from: 'orders', to: 'worker', kind: 'consume' });
    advance(32);
    expect(viz.graph.nodes.get('orders').items).toEqual(['m1']);
    expect(viz.scene.nodeById.get('orders').items.filter((i) => !i.ghost).length).toBe(1);
  });
  it('pushes and pops stack frames', async () => {
    const { viz, advance } = await setup();
    viz.traffic.emit({ from: 'worker', to: 'frames', kind: 'push', payload: 'f1' });
    advance(900);
    expect(viz.graph.nodes.get('frames').items).toEqual(['f1']);
    viz.op('frames', 'push', 'f2');
    expect(viz.graph.nodes.get('frames').items).toEqual(['f1', 'f2']);
    viz.traffic.emit({ from: 'frames', to: 'worker', kind: 'pop' });
    advance(32);
    expect(viz.graph.nodes.get('frames').items).toEqual(['f1']);
  });
  it('moves the head of one queue into another along a move edge (a DLQ redrive)', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load({
      nodes: [{ id: 'orders', kind: 'queue' }, { id: 'orders.dlq', kind: 'queue', items: ['m1', 'm2'] }],
      edges: [{ from: 'orders.dlq', to: 'orders', kind: 'move' }],
    });
    const { advance } = clock(viz);
    const ops = [];
    viz.on('op', ({ node, op, args }) => ops.push(`${op} ${node} ${args.join()}`));
    viz.traffic.emit({ from: 'orders.dlq', to: 'orders', kind: 'move', duration: 400, payload: 'm1' });
    advance(16);
    // the source loses its head when the particle leaves; the target gets it on arrival
    expect(viz.graph.nodes.get('orders.dlq').items).toEqual(['m2']);
    expect(viz.graph.nodes.get('orders').items ?? []).toEqual([]);
    expect(viz.traffic.particles.length).toBe(1);
    advance(2000);
    expect(viz.graph.nodes.get('orders').items).toEqual(['m1']);
    expect(ops).toEqual(['dequeue orders.dlq m1', 'enqueue orders m1']);
  });
  it('runs both ops of a move at once in rate mode', async () => {
    const viz = createSystemViz(null, { clock: 'manual', traffic: { mode: 'rate' } });
    await viz.load({
      nodes: [{ id: 'orders', kind: 'queue' }, { id: 'orders.dlq', kind: 'queue', items: ['m1'] }],
      edges: [{ from: 'orders.dlq', to: 'orders', kind: 'move' }],
    });
    viz.traffic.emit({ from: 'orders.dlq', to: 'orders', kind: 'move', payload: 'm1' });
    viz.tick(16);
    expect(viz.graph.nodes.get('orders.dlq').items).toEqual([]);
    expect(viz.graph.nodes.get('orders').items).toEqual(['m1']);
  });
  it('fans out topic publishes to subscribers', async () => {
    const { viz, advance } = await setup();
    viz.traffic.emit({ from: 'api', to: 'topic', kind: 'publish', payload: 'evt' });
    advance(900);
    advance(16);
    const edges = viz.traffic.particles.map((p) => p.edge).sort();
    expect(edges).toEqual(['topic->sub1', 'topic->sub2']);
  });
  it('marks errors', async () => {
    const { viz, advance } = await setup();
    viz.traffic.emit({ from: 'api', to: 'orders', kind: 'publish', status: 'error' });
    advance(16);
    expect(viz.traffic.particles[0].color).toBe(lightTheme.heat.error);
    advance(900);
    expect(viz.traffic.nodeStats.get('orders').errorRatio).toBeGreaterThan(0.9);
  });
  it('reports unroutable traversals and can create edges', async () => {
    const { viz, advance } = await setup();
    const unroutable = [];
    viz.traffic.on('unroutable', (e) => unroutable.push(e));
    viz.traffic.emit({ from: 'sub1', to: 'sub2' });
    advance(16);
    expect(unroutable.length).toBe(1);
    const auto = createSystemViz(null, { clock: 'manual', traffic: { autoEdges: true } });
    await auto.load(model);
    auto.traffic.emit({ from: 'sub1', to: 'sub2' });
    auto.tick(16);
    await auto.ready();
    expect(auto.graph.findEdge('sub1', 'sub2')).toBeTruthy();
  });
  it('switches to rate mode under load and back', async () => {
    const { viz, advance } = await setup({ autoThreshold: 50 });
    const modes = [];
    viz.traffic.on('mode', (m) => modes.push(m));
    for (let f = 0; f < 10; f++) {
      viz.traffic.emit(Array.from({ length: 30 }, () => ({ from: 'api', to: 'orders', kind: 'publish' })));
      advance(16);
    }
    expect(viz.traffic.mode).toBe('rate');
    expect(viz.traffic.particles.length).toBeLessThanOrEqual(viz.traffic.options.maxParticles);
    advance(5000);
    expect(viz.traffic.mode).toBe('event');
    expect(modes).toEqual(['rate', 'event']);
  });
  it('spawns from configured rates in rate mode', async () => {
    const { viz, advance } = await setup({ mode: 'rate' });
    viz.traffic.setRate('api->orders', 20, { errorRatio: 0.5 });
    advance(500);
    const n = viz.traffic.particles.length;
    expect(n).toBeGreaterThan(5);
    expect(viz.traffic.particles.some((p) => p.status === 'error')).toBe(true);
  });
  it('caps live particles', async () => {
    const { viz, advance } = await setup({ maxParticles: 10, mode: 'event' });
    viz.traffic.emit(Array.from({ length: 50 }, () => ({ from: 'api', to: 'orders', kind: 'publish' })));
    advance(16);
    expect(viz.traffic.particles.length).toBe(10);
  });
  it('replays the buffered log', async () => {
    const { viz, advance } = await setup();
    viz.traffic.emit({ from: 'api', to: 'orders', kind: 'publish', ts: 1000 });
    viz.traffic.emit({ from: 'api', to: 'orders', kind: 'publish', ts: 2000 });
    advance(2000);
    expect(viz.traffic.particles.length).toBe(0);
    const spawned = [];
    viz.traffic.on('spawn', (p) => spawned.push(p.event.ts));
    viz.traffic.replay({ from: 500, speed: 2 });
    expect(viz.traffic.timeline.mode).toBe('replay');
    advance(300);
    expect(viz.traffic.particles.length).toBe(1);
    expect(spawned).toEqual([1000]);
    advance(600);
    // particles move at replay speed, so the first one has already arrived
    expect(spawned).toEqual([1000, 2000]);
    expect(viz.traffic.particles.length).toBe(1);
    viz.traffic.pause();
    const t = viz.traffic.timeline.time;
    advance(100);
    expect(viz.traffic.timeline.time).toBe(t);
    viz.traffic.live();
    expect(viz.traffic.timeline.mode).toBe('live');
  });
  it('handles structural events on the traffic channel', async () => {
    const { viz, advance } = await setup();
    viz.traffic.emit({ type: 'node.add', node: { id: 'cache', kind: 'cache' } });
    viz.traffic.emit({ type: 'edge.add', edge: { from: 'api', to: 'cache', kind: 'read' } });
    viz.traffic.emit({ type: 'primitive.op', id: 'frames', op: 'push', args: ['x'] });
    advance(16);
    await viz.ready();
    expect(viz.scene.nodeById.has('cache')).toBe(true);
    expect(viz.scene.edgeById.has('api->cache')).toBe(true);
    expect(viz.graph.nodes.get('frames').items).toEqual(['x']);
  });
  it('invokes hooks', async () => {
    const seen = [];
    const viz = createSystemViz(null, { clock: 'manual', hooks: { onTraversal: (ev) => { seen.push(ev.kind); return ev.kind !== 'drop'; }, onFrame: (s) => seen.push(`frame:${s.particles.length}`) } });
    await viz.load(model);
    viz.traffic.emit([{ from: 'api', to: 'orders', kind: 'publish' }, { from: 'api', to: 'orders', kind: 'drop' }]);
    viz.tick(16);
    expect(seen).toEqual(['publish', 'drop', 'frame:1']);
  });
});
