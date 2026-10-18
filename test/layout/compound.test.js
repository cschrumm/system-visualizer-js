import { describe, it, expect } from 'vitest';
import { runLayout, createRegistry, lightTheme, SystemGraph } from 'systemviz';
import { assertNoOverlaps } from '../helpers/fixtures.js';

const layout = (model, options) => runLayout(SystemGraph.fromJSON(model), { registry: createRegistry(), theme: lightTheme, options });
const inside = (inner, outer) => Math.abs(inner.x - outer.x) + inner.width / 2 <= outer.width / 2 + 1e-6 && Math.abs(inner.y - outer.y) + inner.height / 2 <= outer.height / 2 + 1e-6;

describe('compound layout', () => {
  it('keeps three levels of nesting inside their parents and reserves header space', async () => {
    const scene = await layout({
      nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'out' }],
      edges: [{ from: 'a', to: 'b' }, { from: 'out', to: 'c' }],
      groups: [{ id: 'l1', label: 'Level 1', children: ['l2', 'c'] }, { id: 'l2', label: 'Level 2', children: ['l3'] }, { id: 'l3', children: ['a', 'b'], layout: { engine: 'grid', padding: 4 } }],
    });
    const g = Object.fromEntries(scene.groups.map((x) => [x.id, x]));
    const n = Object.fromEntries(scene.nodes.map((x) => [x.id, x]));
    expect(inside(g.l3, g.l2) && inside(g.l2, g.l1) && inside(n.a, g.l3) && inside(n.c, g.l1)).toBe(true);
    expect(g.l1.depthLevel).toBe(0);
    expect(g.l3.depthLevel).toBe(2);
    expect(n.a.y - n.a.height / 2).toBeGreaterThanOrEqual(g.l3.y - g.l3.height / 2 + 4);
    expect(g.l1.y - g.l1.height / 2 + scene.options.headerHeight).toBeLessThanOrEqual(g.l2.y - g.l2.height / 2 + 1e-6);
    expect(n.a.y).toBeCloseTo(n.b.y, 5); // grid inside the innermost group
  });
  it('lifts edges to collapsed groups and drops internal ones', async () => {
    const scene = await layout({
      nodes: [{ id: 'x' }, { id: 'a' }, { id: 'b' }],
      edges: [{ from: 'x', to: 'a' }, { from: 'a', to: 'b' }, { from: 'b', to: 'x' }],
      groups: [{ id: 'outer', children: ['inner'] }, { id: 'inner', kind: 'box', children: ['a', 'b'] }],
    });
    expect(scene.nodeById.get('inner')).toMatchObject({ isGroup: true, kind: 'box', meta: { collapsed: true, children: 2 } });
    expect(scene.edgeById.get('x->a')).toMatchObject({ from: 'x', to: 'inner', modelFrom: 'x', modelTo: 'a' });
    expect(scene.edgeById.get('b->x')).toMatchObject({ from: 'inner', to: 'x' });
    expect(scene.edgeById.has('a->b')).toBe(false);
    expect(scene.groups.map((g) => g.id)).toEqual(['outer']);
  });
  it('draws an empty group as a box and expands a collapsed group on demand', async () => {
    const graph = SystemGraph.fromJSON({ nodes: [{ id: 'a' }], groups: [{ id: 'empty' }, { id: 'box', kind: 'box', children: ['a'] }] });
    const ctx = { registry: createRegistry(), theme: lightTheme };
    let scene = await runLayout(graph, ctx);
    expect(scene.nodeById.get('empty').isGroup).toBe(true);
    graph.expand('box');
    scene = await runLayout(graph, ctx);
    expect(scene.groups.map((g) => g.id)).toEqual(['box']);
    expect(scene.nodeById.has('a')).toBe(true);
  });
  it('per-group engine and direction override the global options', async () => {
    const scene = await layout({
      nodes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
      edges: [{ from: 'a', to: 'b' }, { from: 'c', to: 'd' }],
      groups: [{ id: 'right', children: ['a', 'b'], layout: { direction: 'RIGHT' } }, { id: 'down', children: ['c', 'd'] }],
    });
    const n = Object.fromEntries(scene.nodes.map((x) => [x.id, x]));
    expect(n.b.x).toBeGreaterThan(n.a.x);
    expect(n.b.y).toBeCloseTo(n.a.y, 5);
    expect(n.d.y).toBeGreaterThan(n.c.y);
    assertNoOverlaps(scene.nodes);
  });
  it('honours ports on the model edges', async () => {
    const scene = await layout({ nodes: [{ id: 'gw', ports: ['out/right/0.5'] }, { id: 'b' }], edges: [{ from: 'gw', to: 'b', fromPort: 'out' }] });
    const e = scene.edges[0];
    const gw = scene.nodeById.get('gw');
    expect(e.points[0].x).toBeCloseTo(gw.x + gw.width / 2, 5);
  });
});
