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

describe('orthogonal items and layer elevations', () => {
  const model = (node, extra = {}) => ({
    layers: [{ id: 'a', z: 0 }, { id: 'b', z: 1 }, { id: 'c', z: 2 }],
    nodes: [{ layer: 'a', orthogonal: true, ...node }, { id: 'up', layer: 'b' }, { id: 'top', layer: 'c' }],
    edges: [],
    ...extra,
  });
  const frames = (n) => Array.from({ length: n }, (_, i) => `f${i}`);
  const zOf = (scene) => Object.fromEntries(scene.layers.map((l) => [l.id, l.z]));

  it('shrinks upright items to fit uprightHeight (default 0.7 × layerGap)', async () => {
    const scene = await runLayout(SystemGraph.fromJSON(model({ id: 's', kind: 'stack', items: frames(12) })), ctx({}));
    const s = scene.nodeById.get('s');
    expect(s.meta.scale).toBeCloseTo(112 / 238, 5); // 12 frames of 18 + 2 gap, minus the last gap
    expect(s.rise).toBeCloseTo(112, 5);
    expect(s.items[0].upright.height).toBeCloseTo(18 * s.meta.scale, 5);
    // the top frame's top face is the node's rise
    const last = s.items.at(-1).upright;
    expect(last.rise + last.height).toBeCloseTo(s.rise, 5);
    // short enough: the layers keep their nominal elevations
    expect(zOf(scene)).toEqual({ a: 0, b: 160, c: 320 });
    expect(scene.layers.every((l) => l.shift === 0)).toBe(true);
  });
  it('keeps full size while the items fit, and honours uprightHeight', async () => {
    const small = await runLayout(SystemGraph.fromJSON(model({ id: 's', kind: 'stack', items: frames(3) })), ctx({}));
    expect(small.nodeById.get('s').meta.scale).toBe(1);
    const tall = await runLayout(SystemGraph.fromJSON(model({ id: 's', kind: 'stack', items: frames(12), uprightHeight: 400 })), ctx({}));
    expect(tall.nodeById.get('s').meta.scale).toBe(1);
    const viaLayout = await runLayout(SystemGraph.fromJSON(model({ id: 's', kind: 'stack', items: frames(6) })), ctx({ uprightHeight: 60 }));
    expect(viaLayout.nodeById.get('s').rise).toBeCloseTo(60, 5);
  });
  it('raises the layers above when the items cannot shrink further', async () => {
    const scene = await runLayout(SystemGraph.fromJSON(model({ id: 's', kind: 'stack', items: frames(12), uprightMinScale: 0.8 })), ctx({}));
    const s = scene.nodeById.get('s');
    expect(s.meta.scale).toBe(0.8);
    const need = s.depth + s.rise + 16; // clearance max(16, 0.1 × layerGap)
    const z = zOf(scene);
    expect(z.a).toBe(0);
    expect(z.b).toBeCloseTo(need, 5);
    expect(z.c).toBeCloseTo(need + 160, 5); // the raise carries over, spacing above is kept
    expect(scene.layers.find((l) => l.id === 'b').shift).toBeCloseTo(need - 160, 5);
    expect(scene.nodeById.get('up').z).toBeCloseTo(need, 5);
    expect(scene.bounds.maxZ).toBeGreaterThanOrEqual(z.c);
  });
  it('ignores items that lie flat, and layers sharing a plane stay on it', async () => {
    const flat = await runLayout(SystemGraph.fromJSON(model({ id: 's', kind: 'stack', items: frames(12), orthogonal: false, uprightMinScale: 1 })), ctx({}));
    expect(zOf(flat)).toEqual({ a: 0, b: 160, c: 320 });
    const m = model({ id: 's', kind: 'stack', items: frames(12), uprightMinScale: 1 });
    m.layers.push({ id: 'a2', z: 0 });
    m.nodes.push({ id: 'beside', layer: 'a2' });
    const shared = await runLayout(SystemGraph.fromJSON(m), ctx({}));
    expect(zOf(shared).a2).toBe(0);
    expect(zOf(shared).b).toBeGreaterThan(160);
  });
  it('queues and trees stand upright too: head and roots at the bottom', async () => {
    const q = await runLayout(SystemGraph.fromJSON(model({ id: 'q', kind: 'queue', capacity: 5, items: ['m1', 'm2'] })), ctx({}));
    const rises = q.nodeById.get('q').items.map((it) => [it.id, it.ghost ?? false, it.upright.rise]);
    expect(rises.map((r) => r[0]).slice(0, 2)).toEqual(['m1', 'm2']);
    expect(rises.map((r) => r[1])).toEqual([false, false, true, true, true]);
    expect(rises[0][2]).toBe(0);
    for (let i = 1; i < rises.length; i++) expect(rises[i][2]).toBeGreaterThan(rises[i - 1][2]);
    const t = await runLayout(SystemGraph.fromJSON(model({ id: 't', kind: 'tree', items: ['r/a/x', 'r/b'] })), ctx({}));
    const tn = t.nodeById.get('t');
    expect(tn.orthogonal).toBe(true);
    const by = Object.fromEntries(tn.items.map((it) => [it.id, it.upright]));
    expect(by.r.rise).toBe(0);
    expect(by['r/a'].rise).toBeGreaterThan(by.r.rise + by.r.height);
    expect(by['r/a/x'].rise).toBeGreaterThan(by['r/a'].rise);
    expect(tn.rise).toBeCloseTo(by['r/a/x'].rise + by['r/a/x'].height, 5);
  });
  it('keeps a fixed base under an upright column, with the flat items shrunk to fit it', async () => {
    const sizes = [];
    for (const n of [1, 6, 12]) {
      const scene = await runLayout(SystemGraph.fromJSON(model({ id: 's', kind: 'stack', items: frames(n) })), ctx({}));
      const s = scene.nodeById.get('s');
      sizes.push([s.width, s.height]);
      for (const it of s.items) {
        expect(Math.abs(it.x) + it.width / 2).toBeLessThanOrEqual(s.width / 2 + 1e-6);
        expect(Math.abs(it.y) + it.height / 2).toBeLessThanOrEqual(s.height / 2 + 1e-6);
      }
    }
    expect(new Set(sizes.map((x) => x.join()))).toEqual(new Set(['96,68']));
    // without orthogonal the stack's footprint grows with its frames
    const flat = await runLayout(SystemGraph.fromJSON(model({ id: 's', kind: 'stack', items: frames(12), orthogonal: false })), ctx({}));
    expect(flat.nodeById.get('s').height).toBeGreaterThan(200);
  });
  it('relayouts a live column once it needs more room, and lowers the layers again when it shrinks', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(model({ id: 's', kind: 'stack', capacity: 12, items: frames(2), uprightMinScale: 1 }));
    expect(zOf(viz.scene).b).toBe(160);
    for (let i = 0; i < 6; i++) viz.op('s', 'push', `p${i}`);
    await viz.ready();
    const s = viz.scene.nodeById.get('s');
    expect(s.rise).toBeCloseTo(8 * 20 - 2, 5);
    expect(zOf(viz.scene).b).toBeCloseTo(s.depth + s.rise + 16, 5);
    for (let i = 0; i < 6; i++) viz.op('s', 'pop');
    await viz.ready();
    expect(zOf(viz.scene).b).toBe(160);
  });
});
