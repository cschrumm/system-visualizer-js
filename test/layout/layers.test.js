import { describe, it, expect } from 'vitest';
import { runLayout, createRegistry, lightTheme, SystemGraph, createSystemViz } from 'systemviz';
import { demoModel, assertNoOverlaps } from '../helpers/fixtures.js';

const ctx = (options) => ({ registry: createRegistry(), theme: lightTheme, options });

describe('layers on z-planes', () => {
  it('uses z × layerGap as elevation, also for non-contiguous z values', async () => {
    const scene = await runLayout(SystemGraph.fromJSON({ layers: [{ id: 'a', z: 0 }, { id: 'b', z: 5 }], nodes: [{ id: 'x', layer: 'a' }, { id: 'y', layer: 'b' }], edges: [{ from: 'x', to: 'y' }] }), ctx({ layerGap: 50 }));
    expect(scene.nodeById.get('y').z).toBe(250);
    expect(scene.layers.map((l) => [l.id, l.z])).toEqual([['a', 0], ['b', 250]]);
    expect(scene.bounds.maxZ).toBeGreaterThanOrEqual(250);
  });
  it('sizes layer planes from their own nodes plus padding', async () => {
    const scene = await runLayout(SystemGraph.fromJSON(demoModel()), ctx({ padding: 10 }));
    const edge = scene.layers.find((l) => l.id === 'edge');
    const web = scene.nodeById.get('web');
    expect(edge.width).toBeCloseTo(web.width + 20, 5);
    expect(edge.x).toBeCloseTo(web.x, 5);
  });
  it('orthogonal cross-layer edges have exactly one vertical riser segment', async () => {
    const scene = await runLayout(SystemGraph.fromJSON(demoModel()), ctx({}));
    const e = scene.edgeById.get('worker->db');
    expect(e.crossLayer).toBe(true);
    let risers = 0;
    for (let i = 0; i + 1 < e.points.length; i++) {
      const a = e.points[i];
      const b = e.points[i + 1];
      if (a.z !== b.z) {
        risers++;
        expect(a.x).toBe(b.x);
        expect(a.y).toBe(b.y);
      }
    }
    expect(risers).toBe(1);
  });
  it('polyline routing degrades to straight across layers', async () => {
    const scene = await runLayout(SystemGraph.fromJSON(demoModel()), ctx({ routing: 'polyline' }));
    expect(scene.edgeById.get('worker->db').points.length).toBe(2);
  });
  it('joint keeps the planes aligned while independent centres each layer', async () => {
    const m = { layers: [{ id: 'a' }, { id: 'b' }], nodes: [{ id: 'x', layer: 'a' }, { id: 'y', layer: 'b' }, { id: 'z', layer: 'b' }], edges: [{ from: 'x', to: 'y' }, { from: 'x', to: 'z' }] };
    const joint = await runLayout(SystemGraph.fromJSON(m), ctx({ strategy: 'joint' }));
    const independent = await runLayout(SystemGraph.fromJSON(m), ctx({ strategy: 'independent' }));
    expect(joint.nodeById.get('x').y).toBeLessThan(joint.nodeById.get('y').y);
    expect(independent.nodeById.get('x').x).toBeCloseTo(0, 5);
    expect(independent.nodeById.get('x').y).toBeCloseTo(0, 5);
    expect(Math.abs(independent.nodeById.get('y').y)).toBeLessThan(30);
    assertNoOverlaps(joint.nodes);
  });
  it('scale multiplies everything consistently', async () => {
    const one = await runLayout(SystemGraph.fromJSON(demoModel()), ctx({ scale: 1 }));
    const three = await runLayout(SystemGraph.fromJSON(demoModel()), ctx({ scale: 3 }));
    const a = one.nodeById.get('api');
    const b = three.nodeById.get('api');
    expect([b.x, b.y, b.z, b.width]).toEqual([a.x * 3, a.y * 3, a.z * 3, a.width * 3]);
    expect(three.edgeById.get('web->api').length).toBeCloseTo(one.edgeById.get('web->api').length * 3, 5);
    expect(three.nodeById.get('orders').items[0].x).toBeCloseTo(one.nodeById.get('orders').items[0].x * 3, 5);
  });
  it('post-processors may replace the scene and abort keeps the previous one', async () => {
    const registry = createRegistry();
    registry.registerPostProcessor({ id: 'shrink', process: (scene) => ({ ...scene, nodes: scene.nodes.slice(0, 1) }) });
    const scene = await runLayout(SystemGraph.fromJSON(demoModel()), { registry, theme: lightTheme });
    expect(scene.nodes.length).toBe(1);
    expect(scene.nodeById.size).toBe(1);
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(demoModel());
    const before = viz.scene;
    const p = viz.relayout({ direction: 'RIGHT' });
    const latest = viz.relayout({ direction: 'LEFT' });
    expect(await p).toBe(before);
    expect(await latest).not.toBe(before);
  });
  it('relayouts when layers are added and nodes move between them', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(demoModel());
    viz.update({ type: 'layer.add', layer: { id: 'infra' } });
    viz.update({ type: 'node.update', id: 'db', patch: { layer: 'infra' } });
    await viz.ready();
    expect(viz.scene.nodeById.get('db').z).toBe(3 * viz.scene.options.layerGap);
    // empty layers are not drawn: data lost its only node, infra gained it
    expect(viz.scene.layers.map((l) => l.id)).toEqual(['edge', 'services', 'infra']);
  });
});
