import { describe, it, expect } from 'vitest';
import { dagreLayout, registerDagre } from '@systemviz/layout-dagre';
import { elkLayout, registerElk, toElkOptions, elkRouter } from '@systemviz/layout-elk';
import { createSystemViz, createRegistry, resolveLayoutOptions } from 'systemviz';
import { demoModel, assertAxisAligned, assertNoOverlaps } from '../helpers/fixtures.js';

describe('@systemviz/layout-dagre', () => {
  it('produces sorted rank bands in every direction and honours engineOptions', () => {
    const g = { nodes: ['a', 'b', 'c'].map((id) => ({ id, width: 80, height: 30 })), edges: [{ id: '1', from: 'a', to: 'b' }, { id: '2', from: 'b', to: 'c' }, { id: 'self', from: 'c', to: 'c' }] };
    for (const direction of ['DOWN', 'UP', 'LEFT', 'RIGHT']) {
      const r = dagreLayout().layout(g, resolveLayoutOptions({ direction, engineOptions: { ranker: 'longest-path' } }));
      const starts = r.rankBands.map((b) => b.start);
      expect(starts).toEqual([...starts].sort((x, y) => x - y));
      expect([r.ranks.get('a'), r.ranks.get('b'), r.ranks.get('c')].sort()).toEqual([0, 1, 2]);
    }
  });
  it('works inside a compound visualization', async () => {
    const registry = createRegistry();
    registerDagre(registry);
    const viz = createSystemViz(null, { clock: 'manual', registry, layout: { engine: 'dagre' } });
    await viz.load(demoModel());
    assertNoOverlaps(viz.scene.nodes);
    expect(viz.scene.edges.every((e) => e.points.length >= 2)).toBe(true);
  });
});

describe('@systemviz/layout-elk', () => {
  it('adapter layoutOptions take precedence over engineOptions', () => {
    const o = toElkOptions(resolveLayoutOptions({ engineOptions: { 'elk.direction': 'LEFT', custom: '1' } }), { layoutOptions: { 'elk.direction': 'UP' }, algorithm: 'stress' });
    expect(o['elk.direction']).toBe('UP');
    expect(o.custom).toBe('1');
    expect(o['elk.algorithm']).toBe('stress');
  });
  it('uses an injected elk instance and aborts', async () => {
    const calls = [];
    const fake = { layout: async (g) => { calls.push(g); return { width: 100, height: 50, children: g.children.map((c, i) => ({ ...c, x: i * 50, y: 0 })), edges: g.edges.map((e) => ({ id: e.id, sections: [{ startPoint: { x: 0, y: 0 }, bendPoints: [{ x: 10, y: 10 }], endPoint: { x: 20, y: 20 } }] })) }; } };
    const engine = elkLayout({ elk: fake });
    const r = await engine.layout({ nodes: [{ id: 'a', width: 10, height: 10, ports: [{ id: 'p', side: 'top' }] }, { id: 'b', width: 10, height: 10 }], edges: [{ id: 'e', from: 'a', to: 'b', fromPort: 'p' }] }, resolveLayoutOptions());
    expect(r.nodes.get('b')).toEqual({ x: 55, y: 5, width: 10, height: 10 });
    expect(r.edges.get('e').points.length).toBe(3);
    expect(calls[0].children[0].ports[0].id).toBe('a::p');
    expect(calls[0].edges[0].sources).toEqual(['a::p']);
    const ac = new AbortController();
    ac.abort();
    await expect(engine.layout({ nodes: [], edges: [] }, resolveLayoutOptions(), ac.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('elkRouter uses sections or falls back to a straight line', () => {
    expect(elkRouter.route({ via: [{ x: 1, y: 1 }, { x: 2, y: 2 }], from: {}, to: {} }).length).toBe(2);
    expect(elkRouter.route({ from: { x: 0, y: 0 }, to: { x: 5, y: 5 } })).toEqual([{ x: 0, y: 0 }, { x: 5, y: 5 }]);
    const registry = createRegistry();
    registerElk(registry);
    expect(() => registerElk(registry, {}, )).toThrow(/already registered/);
  });
  it('runs real elkjs on the demo model with orthogonal sections', async () => {
    const registry = createRegistry();
    registerElk(registry);
    const viz = createSystemViz(null, { clock: 'manual', registry, layout: { engine: 'elk', routing: 'elk' } });
    await viz.load(demoModel());
    assertNoOverlaps(viz.scene.nodes);
    // ELK routes edges whose endpoints share a container; cross-container edges fall back to straight lines
    const parent = (id) => viz.graph.element(id)?.parent ?? null;
    for (const e of viz.scene.edges) if (!e.crossLayer && !e.selfLoop && parent(e.from) === parent(e.to)) assertAxisAligned(e.points);
  }, 30000);
});
