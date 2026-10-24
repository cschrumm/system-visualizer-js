import { describe, it, expect } from 'vitest';
import { elkLayout, toElkOptions, registerElk } from '@systemviz/layout-elk';
import { createSystemViz, createRegistry, resolveLayoutOptions } from 'systemviz';

describe('@systemviz/layout-elk', () => {
  it('maps the shared vocabulary to ELK options', () => {
    const o = toElkOptions(resolveLayoutOptions({ direction: 'RIGHT', routing: 'orthogonal', nodeGap: 30, rankGap: 80, padding: 10, engineOptions: { 'elk.layered.cycleBreaking.strategy': 'DEPTH_FIRST' } }));
    expect(o['elk.direction']).toBe('RIGHT');
    expect(o['elk.edgeRouting']).toBe('ORTHOGONAL');
    expect(o['elk.spacing.nodeNode']).toBe('30');
    expect(o['elk.layered.spacing.nodeNodeBetweenLayers']).toBe('80');
    expect(o['elk.padding']).toBe('[top=10,left=10,bottom=10,right=10]');
    expect(o['elk.layered.cycleBreaking.strategy']).toBe('DEPTH_FIRST');
  });
  it('runs elkjs in-process and returns centers, sections and ports', async () => {
    const engine = elkLayout();
    const r = await engine.layout(
      {
        nodes: [{ id: 'a', width: 100, height: 40, ports: [{ id: 'out', side: 'right' }] }, { id: 'b', width: 100, height: 40 }, { id: 'c', width: 60, height: 30 }],
        edges: [{ id: 'ab', from: 'a', to: 'b', fromPort: 'out' }, { id: 'bc', from: 'b', to: 'c' }, { id: 'ca', from: 'c', to: 'a' }],
      },
      resolveLayoutOptions({ direction: 'DOWN', routing: 'orthogonal' }),
    );
    expect(r.nodes.size).toBe(3);
    expect(r.width).toBeGreaterThan(0);
    expect(r.edges.get('ab').points.length).toBeGreaterThanOrEqual(2);
    expect(r.nodes.get('a').y).toBeLessThan(r.nodes.get('b').y);
  }, 20000);
  it('plugs into a visualization with the elk router', async () => {
    const registry = createRegistry();
    registerElk(registry);
    const viz = createSystemViz(null, { clock: 'manual', registry, layout: { engine: 'elk', routing: 'elk' } });
    await viz.load({ nodes: [{ id: 'x' }, { id: 'y' }, { id: 'z' }], edges: [{ from: 'x', to: 'y' }, { from: 'y', to: 'z' }, { from: 'x', to: 'z' }] });
    expect(viz.scene.nodes.length).toBe(3);
    const long = viz.scene.edgeById.get('x->z');
    expect(long.points.length).toBeGreaterThanOrEqual(2);
    for (let i = 0; i + 1 < long.points.length; i++) {
      const a = long.points[i], b = long.points[i + 1];
      expect(Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6).toBe(true);
    }
  }, 20000);
});
