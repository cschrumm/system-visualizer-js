import { describe, it, expect } from 'vitest';
import { dagreLayout, registerDagre } from '@systemviz/layout-dagre';
import { createSystemViz, createRegistry, resolveLayoutOptions } from 'systemviz';

describe('@systemviz/layout-dagre', () => {
  it('lays out a chain with ranks and bend points', () => {
    const engine = dagreLayout();
    const r = engine.layout(
      { nodes: ['a', 'b', 'c'].map((id) => ({ id, width: 100, height: 40 })), edges: [{ id: 'ab', from: 'a', to: 'b' }, { id: 'bc', from: 'b', to: 'c' }, { id: 'ac', from: 'a', to: 'c' }, { id: 'ac2', from: 'a', to: 'c' }, { id: 'ac3', from: 'a', to: 'c' }] },
      resolveLayoutOptions({ nodeGap: 20, rankGap: 50 }),
    );
    expect(r.nodes.size).toBe(3);
    expect(r.ranks.get('a')).toBe(0);
    expect(r.ranks.get('c')).toBe(2);
    expect(r.rankBands.length).toBe(3);
    expect(r.edges.get('ac').points).toEqual(r.edges.get('ac3').points);
    expect(r.nodes.get('a').y).toBeLessThan(r.nodes.get('c').y);
  });
  it('plugs into a visualization', async () => {
    const registry = createRegistry();
    registerDagre(registry);
    const viz = createSystemViz(null, { clock: 'manual', registry, layout: { engine: 'dagre', direction: 'RIGHT' } });
    await viz.load({ nodes: [{ id: 'x' }, { id: 'y' }], edges: [{ from: 'x', to: 'y' }] });
    expect(viz.scene.nodeById.get('x').x).toBeLessThan(viz.scene.nodeById.get('y').x);
    expect(viz.scene.edges[0].points.length).toBeGreaterThanOrEqual(2);
  });
});
