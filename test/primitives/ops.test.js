import { describe, it, expect } from 'vitest';
import { createSystemViz, createRegistry, applyPrimitiveOp, SystemGraph, stackMicroLayout, queueMicroLayout, topicMicroLayout, treeMicroLayout, normalizeItems, resolveLayoutOptions } from 'systemviz';
import { demoModel, clock } from '../helpers/fixtures.js';

const ctx = { kind: {}, options: resolveLayoutOptions(), registry: createRegistry() };

describe('primitive micro layouts', () => {
  it('stack hides frames beyond capacity and reports the top', () => {
    const r = stackMicroLayout({ id: 's', kind: 'stack', items: ['a', 'b', 'c', 'd'], capacity: 2 }, ctx);
    expect(r.items.map((i) => i.label)).toEqual(['c', 'd']);
    expect(r.meta).toEqual({ hidden: 2, overflow: 2, top: 'd', scale: 1 });
    expect(r.items[0].y).toBeGreaterThan(r.items[1].y); // bottom-up
  });
  it('queue caps slots at 12 and reports fill and overflow', () => {
    const r = queueMicroLayout({ id: 'q', kind: 'queue', items: Array.from({ length: 14 }, (_, i) => `m${i}`), capacity: 20 }, ctx);
    expect(r.items.length).toBe(12);
    expect(r.items.every((i) => !i.ghost)).toBe(true);
    expect(r.meta).toMatchObject({ overflow: 2, fill: 0.7, depthCount: 14, capacity: 20 });
    const empty = queueMicroLayout({ id: 'q', kind: 'queue', capacity: 3 }, ctx);
    expect(empty.items.map((i) => i.ghost)).toEqual([true, true, true]);
  });
  it('a flat queue with a wider explicit width spreads its slots over it at fixed places', () => {
    const queue = (n, extra = {}) => queueMicroLayout({ id: 'q', kind: 'queue', width: 1000, items: Array.from({ length: n }, (_, i) => `m${i}`), ...extra }, ctx);
    const xs = (r) => r.items.map((i) => i.x);
    // twelve cells across 1000 - 2 × 8 padding: the first slot centers in the first cell
    expect(queue(1).items[0].x).toBeCloseTo(-500 + 8 + 984 / 24, 6);
    expect(xs(queue(5)).slice(0, 1)).toEqual(xs(queue(1))); // slots keep their places as the queue fills
    expect(xs(queue(12)).at(-1)).toBeCloseTo(500 - 8 - 984 / 24, 6);
    expect(queue(3).items[0].width).toBe(42); // slots grow, up to 3× their default width
    // a capacity sets the number of cells; orthogonal queues and narrow widths keep the packed row
    const capped = queue(2, { capacity: 4 });
    expect(capped.items[1].x - capped.items[0].x).toBeCloseTo(984 / 4, 6);
    const packed = queueMicroLayout({ id: 'q', kind: 'queue', width: 100, items: ['a', 'b'] }, ctx);
    expect(packed.items[1].x - packed.items[0].x).toBe(17);
  });
  it('capacity is optional: without it queues and stacks size to their items', () => {
    const stack = (n) => stackMicroLayout({ id: 's', kind: 'stack', items: Array.from({ length: n }, (_, i) => `f${i}`) }, ctx);
    expect(stack(0).items).toEqual([]);
    expect(stack(3).items).toHaveLength(3);
    expect(stack(3).height).toBeLessThan(stack(5).height);
    expect(stack(20).items).toHaveLength(12);
    expect(stack(20).meta.hidden).toBe(8);
    const queue = (n) => queueMicroLayout({ id: 'q', kind: 'queue', items: Array.from({ length: n }, (_, i) => `m${i}`) }, ctx);
    expect(queue(0).items.map((i) => i.ghost)).toEqual([true]);
    expect(queue(3).items.map((i) => i.ghost)).toEqual([false, false, false]);
    expect(queue(15).meta).toMatchObject({ overflow: 3, depthCount: 15, capacity: 0 });
    // with a capacity the size is fixed, whatever the item count
    const capped = (n) => stackMicroLayout({ id: 's', kind: 'stack', capacity: 4, items: Array.from({ length: n }, (_, i) => `f${i}`) }, ctx);
    expect(capped(1).height).toBe(capped(4).height);
  });
  it('an uncapped stack relayouts as it grows; a capped one does not', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load({ nodes: [{ id: 'free', kind: 'stack', items: ['a'] }, { id: 'fixed', kind: 'stack', capacity: 4, items: ['a'] }] });
    const h = (id) => viz.scene.nodeById.get(id).height;
    const free = h('free');
    const fixed = h('fixed');
    viz.op('fixed', 'push', 'b');
    viz.op('free', 'push', 'b');
    await viz.ready();
    expect(h('fixed')).toBe(fixed);
    expect(h('free')).toBeGreaterThan(free);
    expect(viz.scene.nodeById.get('free').items).toHaveLength(2);
    // an unbounded queue never overflows to its dead-letter node
    await viz.load({ nodes: [{ id: 'q', kind: 'queue', deadLetter: 'dlq' }, { id: 'dlq', kind: 'queue' }] });
    for (let i = 0; i < 30; i++) viz.op('q', 'enqueue', i);
    expect(viz.graph.getNode('q').items).toHaveLength(30);
    expect(viz.graph.getNode('dlq').items ?? []).toHaveLength(0);
  });
  it('topic renders partitions as ghost items', () => {
    expect(topicMicroLayout({ id: 't', kind: 'topic', partitions: 3 }, ctx).items.map((i) => i.ghost)).toEqual([true, true, true]);
    expect(topicMicroLayout({ id: 't', kind: 'topic' }, ctx).items).toEqual([]);
  });
  it('tree expands path strings, nests objects and hides collapsed subtrees', () => {
    const r = treeMicroLayout({ id: 't', kind: 'tree', items: ['app', 'app/db', 'app/db/pool', { id: 'x', label: 'X', children: [{ id: 'x/y' }] }] }, ctx);
    expect(r.items.map((i) => i.id).sort()).toEqual(['app', 'app/db', 'app/db/pool', 'x', 'x/y']);
    expect(r.items.find((i) => i.id === 'app/db/pool').parent).toBe('app/db');
    const collapsed = treeMicroLayout({ id: 't', kind: 'tree', items: ['app', 'app/db', 'app/db/pool'], collapsed: ['app/db'] }, ctx);
    expect(collapsed.items.map((i) => i.id)).toEqual(['app', 'app/db']);
    expect(collapsed.items[1].collapsed).toBe(true);
  });
  it('normalizeItems accepts strings and objects', () => {
    expect(normalizeItems(['a', { id: 'b', label: 'B' }, 3])).toEqual([{ id: 'a', label: 'a', data: 'a' }, { id: 'b', label: 'B', data: { id: 'b', label: 'B' } }, { id: '3', label: '3', data: 3 }]);
  });
});

describe('primitive operations', () => {
  const graph = () => SystemGraph.fromJSON(demoModel());
  const registry = createRegistry();

  it('stack push/pop/peek/clear', () => {
    const g = graph();
    expect(applyPrimitiveOp(g, registry, 'frames', 'pop')).toEqual({ popped: undefined, depth: 0 });
    applyPrimitiveOp(g, registry, 'frames', 'push', ['a']);
    applyPrimitiveOp(g, registry, 'frames', 'push');
    expect(g.getNode('frames').items.length).toBe(2);
    expect(applyPrimitiveOp(g, registry, 'frames', 'peek').depth).toBe(2);
    expect(applyPrimitiveOp(g, registry, 'frames', 'pop').popped).toMatchObject({ label: '' });
    expect(applyPrimitiveOp(g, registry, 'frames', 'clear')).toEqual({ depth: 0 });
  });
  it('queue enqueue over capacity reports overflow and the dead letter target', () => {
    const g = graph();
    for (const m of ['a', 'b', 'c']) applyPrimitiveOp(g, registry, 'orders', 'enqueue', [m]);
    expect(applyPrimitiveOp(g, registry, 'orders', 'enqueue', ['d'])).toEqual({ overflow: 'd', depth: 3, deadLetter: 'dlq' });
    expect(g.getNode('orders').items).toEqual(['a', 'b', 'c']);
    expect(applyPrimitiveOp(g, registry, 'orders', 'dequeue')).toEqual({ dequeued: 'a', depth: 2 });
    expect(applyPrimitiveOp(g, registry, 'orders', 'peek')).toEqual({ head: 'b', depth: 2 });
    expect(applyPrimitiveOp(g, registry, 'dlq', 'dequeue')).toEqual({ dequeued: undefined, depth: 0 });
  });
  it('topic publish/enqueue fan out and dequeue is a no-op', () => {
    const g = graph();
    expect(applyPrimitiveOp(g, registry, 'events', 'publish', ['m'])).toEqual({ fanout: true, item: 'm' });
    expect(applyPrimitiveOp(g, registry, 'events', 'enqueue', ['m2']).fanout).toBe(true);
    expect(applyPrimitiveOp(g, registry, 'events', 'dequeue')).toEqual({});
  });
  it('tree insert/remove/collapse with objects and path strings', () => {
    const g = graph();
    g.addNode({ id: 't', kind: 'tree', items: ['app', 'app/db', { id: 'cfg', label: 'cfg' }] });
    applyPrimitiveOp(g, registry, 't', 'insert', [{ id: 'app/cache', label: 'cache' }, 'app']);
    applyPrimitiveOp(g, registry, 't', 'insert', [{ id: 'cfg/x', label: 'x' }, 'cfg']);
    applyPrimitiveOp(g, registry, 't', 'insert', ['root']);
    expect(g.getNode('t').items).toEqual(['app', 'app/db', { id: 'cfg', label: 'cfg', children: [{ id: 'cfg/x', label: 'x' }] }, 'app/cache', { id: 'root', label: 'root' }]);
    expect(applyPrimitiveOp(g, registry, 't', 'remove', ['app'])).toEqual({ removed: 'app' });
    expect(g.getNode('t').items.filter((x) => typeof x === 'string')).toEqual([]);
    expect(g.getNode('t').items.length).toBe(2);
    expect(applyPrimitiveOp(g, registry, 't', 'remove', ['cfg/x']).removed).toEqual({ id: 'cfg/x', label: 'x' });
    expect(applyPrimitiveOp(g, registry, 't', 'remove', ['nope'])).toEqual({ removed: null });
    expect(() => applyPrimitiveOp(g, registry, 't', 'insert', [{ id: 'z' }, 'missing'])).toThrow(/unknown parent/);
    applyPrimitiveOp(g, registry, 't', 'collapse', ['cfg']);
    applyPrimitiveOp(g, registry, 't', 'toggle', ['root']);
    expect(g.getNode('t').collapsed).toEqual(['cfg', 'root']);
    applyPrimitiveOp(g, registry, 't', 'expand', ['cfg']);
    applyPrimitiveOp(g, registry, 't', 'toggle', ['root']);
    expect(g.getNode('t').collapsed).toEqual([]);
  });
  it('rejects unknown nodes and operations', () => {
    const g = graph();
    expect(() => applyPrimitiveOp(g, registry, 'nope', 'push')).toThrow(/Unknown node/);
    expect(() => applyPrimitiveOp(g, registry, 'api', 'push')).toThrow(/no operation "push"/);
  });
});

describe('primitives through a visualization', () => {
  it('item changes refresh the scene without a relayout', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(demoModel());
    let layouts = 0;
    viz.on('layout', () => layouts++);
    viz.op('dlq', 'enqueue', 'm1');
    await viz.ready();
    expect(layouts).toBe(0);
    expect(viz.scene.nodeById.get('dlq').items.filter((i) => !i.ghost).length).toBe(1);
  });
  it('overflow goes to the dead letter queue via its edge, or directly without one', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    const c = clock(viz);
    await viz.load(demoModel());
    for (const m of ['a', 'b', 'c', 'd']) viz.op('orders', 'enqueue', m);
    c.advance(16);
    expect(viz.traffic.particles.map((p) => p.edge)).toEqual(['orders->dlq']);
    c.advance(1000);
    expect(viz.graph.getNode('dlq').items).toEqual(['d']);
    viz.update((g) => g.removeEdge('orders->dlq'));
    await viz.ready();
    viz.op('orders', 'enqueue', 'e');
    expect(viz.graph.getNode('dlq').items).toEqual(['d', 'e']);
  });
  it('topic publish emits one traversal per outgoing edge', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    const c = clock(viz);
    await viz.load(demoModel());
    viz.update((g) => g.addEdge({ from: 'events', to: 'db', kind: 'consume' }));
    await viz.ready();
    viz.op('events', 'publish', 'evt');
    c.advance(16);
    expect(viz.traffic.particles.map((p) => p.edge).sort()).toEqual(['events->db', 'events->mailer']);
    expect(viz.traffic.particles.every((p) => p.event.payload === 'evt')).toBe(true);
  });
  it('custom primitives work end to end', async () => {
    const registry = createRegistry();
    registry.registerPrimitive({
      kind: 'ring',
      width: 80,
      height: 80,
      layout: (node) => ({ width: 80, height: 80, items: (node.items ?? []).map((it, i) => ({ id: String(it), label: String(it), x: Math.cos(i) * 20, y: Math.sin(i) * 20, width: 10, height: 10 })) }),
      ops: { add: (node, item) => { node.items = [...(node.items ?? []), item]; return { size: node.items.length }; } },
    });
    const viz = createSystemViz(null, { clock: 'manual', registry });
    await viz.load({ nodes: [{ id: 'r', kind: 'ring', items: ['a'] }] });
    expect(viz.op('r', 'add', 'b')).toEqual({ size: 2 });
    expect(viz.scene.nodeById.get('r').items.length).toBe(2);
    expect(viz.scene.nodeById.get('r').style.shape).toBe('box');
  });
});
