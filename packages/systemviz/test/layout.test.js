import { describe, it, expect } from 'vitest';
import { layeredLayout, treeLayout, gridLayout, forceLayout, manualLayout, routeOrthogonal, routeGeneric, runLayout, createRegistry, SystemGraph, lightTheme, resolveLayoutOptions } from '../src/index.js';

const opts = resolveLayoutOptions({ nodeGap: 20, rankGap: 40, edgeGap: 8 });

function overlaps(a, b) {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 - 1e-6 && Math.abs(a.y - b.y) < (a.height + b.height) / 2 - 1e-6;
}

function noOverlaps(result) {
  const rects = [...result.nodes.values()];
  for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) if (overlaps(rects[i], rects[j])) return false;
  return true;
}

const chain = {
  nodes: ['a', 'b', 'c', 'd'].map((id) => ({ id, width: 100, height: 40 })),
  edges: [
    { id: 'ab', from: 'a', to: 'b' },
    { id: 'bc', from: 'b', to: 'c' },
    { id: 'cd', from: 'c', to: 'd' },
    { id: 'ad', from: 'a', to: 'd' },
  ],
};

describe('layered engine', () => {
  it('assigns increasing ranks along the flow', () => {
    const r = layeredLayout(chain, opts);
    expect(r.ranks.get('a')).toBe(0);
    expect(r.ranks.get('b')).toBe(1);
    expect(r.ranks.get('c')).toBe(2);
    expect(r.ranks.get('d')).toBe(3);
    const ys = ['a', 'b', 'c', 'd'].map((id) => r.nodes.get(id).y);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
    expect(noOverlaps(r)).toBe(true);
    expect(r.rankBands.length).toBe(4);
  });
  it('provides bend points for long edges', () => {
    const r = layeredLayout(chain, opts);
    expect(r.edges.get('ad').points.length).toBe(2);
    expect(r.edges.get('ab').points.length).toBe(0);
  });
  it('handles cycles', () => {
    const r = layeredLayout({ nodes: chain.nodes, edges: [...chain.edges, { id: 'da', from: 'd', to: 'a' }] }, opts);
    expect(r.nodes.size).toBe(4);
    expect(noOverlaps(r)).toBe(true);
  });
  it('transforms directions', () => {
    const down = layeredLayout(chain, opts);
    const right = layeredLayout(chain, { ...opts, direction: 'RIGHT' });
    const up = layeredLayout(chain, { ...opts, direction: 'UP' });
    expect(right.nodes.get('a').x).toBeLessThan(right.nodes.get('d').x);
    // main axis holds the node widths (100) in RIGHT mode, heights (40) in DOWN mode
    expect(right.width).toBe(4 * 100 + 3 * 40);
    expect(down.height).toBe(4 * 40 + 3 * 40);
    expect(right.height).toBeLessThan(right.width);
    expect(up.nodes.get('a').y).toBeGreaterThan(up.nodes.get('d').y);
  });
  it('is deterministic', () => {
    const a = layeredLayout(chain, opts);
    const b = layeredLayout(chain, opts);
    expect([...a.nodes]).toEqual([...b.nodes]);
  });
  it('lays out a wide fan-out without overlaps', () => {
    const nodes = [{ id: 'root', width: 80, height: 30 }];
    const edges = [];
    for (let i = 0; i < 12; i++) {
      nodes.push({ id: `n${i}`, width: 60 + (i % 3) * 30, height: 30 });
      edges.push({ id: `e${i}`, from: 'root', to: `n${i}` });
      if (i > 0 && i % 4 === 0) edges.push({ id: `x${i}`, from: `n${i - 1}`, to: `n${i}` });
    }
    const r = layeredLayout({ nodes, edges }, opts);
    expect(noOverlaps(r)).toBe(true);
  });
  it('handles empty graphs', () => {
    const r = layeredLayout({ nodes: [], edges: [] }, opts);
    expect(r.width).toBe(0);
  });
});

describe('tree engine', () => {
  it('centers parents over children and avoids overlaps', () => {
    const nodes = ['r', 'a', 'b', 'c', 'a1', 'a2', 'c1'].map((id) => ({ id, width: 40, height: 20 }));
    const edges = [['r', 'a'], ['r', 'b'], ['r', 'c'], ['a', 'a1'], ['a', 'a2'], ['c', 'c1']].map(([from, to]) => ({ id: `${from}${to}`, from, to }));
    const r = treeLayout({ nodes, edges }, opts);
    expect(noOverlaps(r)).toBe(true);
    expect(r.ranks.get('r')).toBe(0);
    expect(r.ranks.get('a1')).toBe(2);
    const a = r.nodes.get('a');
    expect(a.x).toBeCloseTo((r.nodes.get('a1').x + r.nodes.get('a2').x) / 2, 5);
    expect(r.nodes.get('r').y).toBeLessThan(a.y);
  });
  it('handles forests', () => {
    const r = treeLayout({ nodes: [{ id: 'x', width: 10, height: 10 }, { id: 'y', width: 10, height: 10 }], edges: [] }, opts);
    expect(noOverlaps(r)).toBe(true);
  });
});

describe('simple engines', () => {
  it('grid places nodes in rows', () => {
    const r = gridLayout({ nodes: [1, 2, 3, 4, 5].map((i) => ({ id: `n${i}`, width: 10, height: 10 })), edges: [] }, { ...opts, columns: 2 });
    expect(r.nodes.get('n3').y).toBeGreaterThan(r.nodes.get('n1').y);
    expect(r.nodes.get('n2').x).toBeGreaterThan(r.nodes.get('n1').x);
  });
  it('manual honours pinned coordinates', () => {
    const r = manualLayout({ nodes: [{ id: 'a', width: 10, height: 10, x: 100, y: 50 }, { id: 'b', width: 10, height: 10 }], edges: [] }, opts);
    expect(r.nodes.get('a')).toMatchObject({ x: 100, y: 50 });
    expect(r.nodes.has('b')).toBe(true);
  });
  it('force separates connected nodes without overlaps', () => {
    const nodes = Array.from({ length: 8 }, (_, i) => ({ id: `n${i}`, width: 30, height: 30 }));
    const edges = nodes.slice(1).map((n, i) => ({ id: `e${i}`, from: 'n0', to: n.id }));
    const r = forceLayout({ nodes, edges }, { ...opts, iterations: 100 });
    expect(noOverlaps(r)).toBe(true);
  });
});

describe('orthogonal routing', () => {
  it('produces axis-aligned segments', () => {
    const from = { id: 'a', x: 0, y: 0, width: 100, height: 40 };
    const to = { id: 'b', x: 300, y: 200, width: 100, height: 40 };
    const pts = routeGeneric(from, to, 0);
    for (let i = 0; i + 1 < pts.length; i++) {
      const dx = Math.abs(pts[i + 1].x - pts[i].x);
      const dy = Math.abs(pts[i + 1].y - pts[i].y);
      expect(dx === 0 || dy === 0).toBe(true);
    }
    expect(pts[0].x).toBe(50);
    expect(pts[pts.length - 1].x).toBe(250);
  });
  it('uses rank channels when ranks are known', () => {
    const req = {
      from: { id: 'a', x: 0, y: 0, width: 100, height: 40 },
      to: { id: 'b', x: 200, y: 100, width: 100, height: 40 },
      options: { ...opts, direction: 'DOWN' },
      fromRank: 0,
      toRank: 1,
      rankBands: [{ start: -20, end: 20 }, { start: 80, end: 120 }],
    };
    const pts = routeOrthogonal(req);
    expect(pts[0]).toEqual({ x: 0, y: 20 });
    expect(pts[pts.length - 1]).toEqual({ x: 200, y: 80 });
    expect(pts.some((p) => p.y === 50)).toBe(true);
  });
  it('routes self loops', () => {
    const pts = routeOrthogonal({ from: { id: 'a', x: 0, y: 0, width: 100, height: 40 }, to: { id: 'a', x: 0, y: 0, width: 100, height: 40 }, options: opts, selfLoop: true });
    expect(pts.length).toBe(4);
    expect(pts.every((p) => p.x >= 50)).toBe(true);
  });
});

describe('runLayout', () => {
  const model = {
    layers: [{ id: 'edge', z: 0 }, { id: 'services', z: 1 }, { id: 'data', z: 2 }],
    nodes: [
      { id: 'web', kind: 'client', layer: 'edge' },
      { id: 'api', kind: 'service', layer: 'services' },
      { id: 'orders', kind: 'queue', layer: 'services', capacity: 5, items: ['a', 'b'] },
      { id: 'worker', kind: 'service', layer: 'services' },
      { id: 'db', kind: 'database', layer: 'data' },
      { id: 'frames', kind: 'stack', layer: 'services', items: ['main', 'parse'] },
    ],
    edges: [
      { from: 'web', to: 'api' },
      { from: 'api', to: 'orders', kind: 'publish' },
      { from: 'orders', to: 'worker', kind: 'consume' },
      { from: 'worker', to: 'db', kind: 'write' },
      { from: 'worker', to: 'frames', kind: 'push' },
      { from: 'worker', to: 'worker', kind: 'retry' },
    ],
    groups: [{ id: 'checkout', label: 'Checkout', children: ['api', 'orders', 'worker'], layout: { direction: 'RIGHT' } }],
  };

  it('produces a positioned scene with layers, groups, items and risers', async () => {
    const graph = SystemGraph.fromJSON(model);
    const scene = await runLayout(graph, { registry: createRegistry(), theme: lightTheme, options: { layerGap: 100 } });
    expect(scene.nodes.length).toBe(6);
    expect(scene.groups.length).toBe(1);
    expect(scene.layers.map((l) => l.z)).toEqual([0, 100, 200]);
    const api = scene.nodeById.get('api');
    const g = scene.groupById.get('checkout');
    expect(api.z).toBe(100);
    expect(Math.abs(api.x - g.x) <= g.width / 2).toBe(true);
    expect(Math.abs(api.y - g.y) <= g.height / 2).toBe(true);
    const orders = scene.nodeById.get('orders');
    expect(orders.items.length).toBe(5);
    expect(orders.items.filter((i) => !i.ghost).length).toBe(2);
    expect(scene.nodeById.get('frames').items.map((i) => i.label)).toEqual(['main', 'parse']);
    const riser = scene.edgeById.get('worker->db');
    expect(riser.crossLayer).toBe(true);
    const zs = new Set(riser.points.map((p) => p.z));
    expect(zs).toEqual(new Set([100, 200]));
    // the vertical riser segment keeps x/y
    const idx = riser.points.findIndex((p, i) => i > 0 && p.z !== riser.points[i - 1].z);
    expect(riser.points[idx].x).toBe(riser.points[idx - 1].x);
    expect(riser.points[idx].y).toBe(riser.points[idx - 1].y);
    expect(scene.edgeById.get('worker->worker').selfLoop).toBe(true);
    expect(scene.edges.every((e) => e.length > 0)).toBe(true);
    expect(scene.edgeById.get('api->orders').style.color).toBe(lightTheme.edgeKinds.publish);
  });

  it('collapses groups into a single node and lifts edges', async () => {
    const graph = SystemGraph.fromJSON(model);
    graph.collapse('checkout');
    const scene = await runLayout(graph, { registry: createRegistry(), theme: lightTheme });
    expect(scene.groups.length).toBe(0);
    const box = scene.nodeById.get('checkout');
    expect(box.isGroup).toBe(true);
    expect(scene.nodeById.has('api')).toBe(false);
    const lifted = scene.edgeById.get('web->api');
    expect(lifted.to).toBe('checkout');
    expect(scene.edgeById.has('api->orders')).toBe(false);
  });

  it('supports joint strategy and scale', async () => {
    const graph = SystemGraph.fromJSON(model);
    const scene = await runLayout(graph, { registry: createRegistry(), theme: lightTheme, options: { strategy: 'joint', scale: 2 } });
    expect(scene.nodes.length).toBe(6);
    expect(scene.nodeById.get('api').width).toBe(240);
  });

  it('honours a pinned manual layout and abort signals', async () => {
    const graph = SystemGraph.fromJSON({ nodes: [{ id: 'a', x: 10, y: 20 }, { id: 'b', x: 200, y: 20 }], edges: [{ from: 'a', to: 'b' }], layout: { engine: 'manual' } });
    const scene = await runLayout(graph, { registry: createRegistry(), theme: lightTheme });
    expect(scene.nodeById.get('b').x - scene.nodeById.get('a').x).toBe(190);
    const ac = new AbortController();
    ac.abort();
    await expect(runLayout(graph, { registry: createRegistry(), theme: lightTheme, signal: ac.signal })).rejects.toThrow();
  });

  it('runs post-processors and custom engines', async () => {
    const registry = createRegistry();
    registry.registerLayout({ id: 'line', layout: (g) => ({ nodes: new Map(g.nodes.map((n, i) => [n.id, { x: i * 200, y: 0, width: n.width, height: n.height }])), width: g.nodes.length * 200, height: 50 }) });
    registry.registerPostProcessor({ id: 'tag', process: (scene) => { scene.nodes.forEach((n) => (n.meta = { ...n.meta, tagged: true })); } });
    const graph = SystemGraph.fromJSON({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }], layout: { engine: 'line', routing: 'straight' } });
    const scene = await runLayout(graph, { registry, theme: lightTheme });
    expect(scene.nodes.every((n) => n.meta.tagged)).toBe(true);
    expect(scene.edges[0].points.length).toBe(2);
  });
});
