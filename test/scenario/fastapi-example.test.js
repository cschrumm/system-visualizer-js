import { describe, it, expect } from 'vitest';
import { createSystemViz, validateModel, normalizeModel, createRegistry, renderToString, lightTheme } from 'systemviz';
import { parse, stringify } from 'systemviz/dsl';
import { loadExampleScene, assertNoOverlaps, clock } from '../helpers/fixtures.js';

const scene = loadExampleScene();
const sorted = (m) => ({ ...m, nodes: [...m.nodes].sort((a, b) => a.id.localeCompare(b.id)), edges: [...m.edges].sort((a, b) => a.id.localeCompare(b.id)) });

describe('FastAPI example scene', () => {
  it('validates and uses only registered kinds', () => {
    expect(validateModel(scene)).toEqual({ valid: true, errors: [] });
    const registry = createRegistry();
    for (const n of scene.nodes) expect(registry.kinds.has(n.kind), n.kind).toBe(true);
    for (const e of scene.edges) expect(registry.edgeKinds.has(e.kind), e.kind).toBe(true);
  });
  it('lays out with every edge routed and no overlaps per layer', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(scene);
    const s = viz.scene;
    expect(s.nodes.length).toBe(scene.nodes.length - 4 + 1); // fulfillment collapsed into one box
    expect(new Set(s.layers.map((l) => l.z)).size).toBe(4);
    for (const l of s.layers) assertNoOverlaps(s.nodes.filter((n) => n.layer === l.id));
    for (const e of s.edges) {
      expect(e.points.length).toBeGreaterThanOrEqual(2);
      expect(e.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))).toBe(true);
    }
    expect(s.edges.some((e) => e.crossLayer)).toBe(true);
    expect(s.edgeById.get('payments->payments').selfLoop).toBe(true);
    for (const g of s.groups) {
      for (const child of g.data.children) {
        const n = s.nodeById.get(child) ?? s.groupById.get(child);
        expect(Math.abs(n.x - g.x) + n.width / 2, `${child} inside ${g.id}`).toBeLessThanOrEqual(g.width / 2 + 1e-6);
      }
    }
    expect(s.nodeById.get('gw').ports.map((p) => p.side)).toEqual(['left', 'left']);
  });
  it('expands the fulfillment box and keeps the independent strategy overlap-free', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(scene);
    viz.expand('fulfillment');
    await viz.ready();
    expect(['worker', 'frames', 'shipping', 'replayer'].every((id) => viz.scene.nodeById.has(id))).toBe(true);
    expect(viz.scene.edgeById.get('worker->frames').from).toBe('worker');
    await viz.relayout({ strategy: 'independent' });
    for (const l of viz.scene.layers) assertNoOverlaps(viz.scene.nodes.filter((n) => n.layer === l.id));
  });
  it('round-trips through the DSL', () => {
    const text = stringify(normalizeModel(scene));
    expect(text).toContain('gateway gw "API gateway" ports=[public/left/0.3, admin/left/0.7]');
    expect(text).toContain('items=[app, app/db, app/db/pool, app/cache, features, features/beta]');
    expect(sorted(normalizeModel(parse(text)))).toEqual(sorted(normalizeModel(scene)));
  });
  it('plays the simulator scenarios: scale-out/in, topic fan-out, queue overflow', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    const c = clock(viz);
    await viz.load(scene);
    const nodes = viz.scene.nodes.length;
    const edges = viz.scene.edges.length;
    viz.traffic.emit([
      { type: 'group.expand', id: 'fulfillment' },
      { type: 'node.add', node: { id: 'worker-2', kind: 'service', parent: 'fulfillment', longRunning: true } },
      { type: 'edge.add', edge: { from: 'orders', to: 'worker-2', kind: 'consume' } },
      { type: 'edge.add', edge: { from: 'worker-2', to: 'db', kind: 'write' } },
    ]);
    c.advance(16);
    await viz.ready();
    expect(viz.scene.nodeById.get('worker-2').parent).toBe('fulfillment');
    viz.traffic.emit([{ type: 'node.remove', id: 'worker-2' }, { type: 'group.collapse', id: 'fulfillment' }]);
    c.advance(16);
    await viz.ready();
    expect(viz.scene.nodes.length).toBe(nodes);
    expect(viz.scene.edges.length).toBe(edges);
    viz.op('events', 'publish', 'evt');
    c.advance(16);
    expect(viz.traffic.particles.map((p) => p.edge).sort()).toEqual(['events->analytics', 'events->indexer', 'events->mailer', 'events->recommender']);
    for (let i = 0; i < 9; i++) viz.op('orders', 'enqueue', `o${i}`);
    c.advance(900);
    expect(viz.graph.getNode('orders').items.length).toBe(8);
    expect(viz.graph.getNode('orders-dlq').items).toEqual(['o8']);
    viz.traffic.emit({ type: 'primitive.op', id: 'config', op: 'insert', args: [{ id: 'features/dark-mode', label: 'dark-mode' }, 'features'] });
    c.advance(16);
    expect(viz.graph.getNode('config').items).toContain('features/dark-mode');
    await viz.ready(); // the tree grew, so it relayouts
    expect(viz.scene.nodeById.get('config').items.some((i) => i.id === 'features/dark-mode')).toBe(true);
  });
  it('renders to SVG with every visible node', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(scene);
    const svg = renderToString(viz.scene, { theme: lightTheme });
    for (const n of viz.scene.nodes) expect(svg).toContain(`data-id="${n.id}"`);
    expect(svg).toContain('order.events');
  });
});
