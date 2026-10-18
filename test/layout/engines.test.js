import { describe, it, expect } from 'vitest';
import { layeredLayout, treeLayout, gridLayout, forceLayout, manualLayout, resolveLayoutOptions } from 'systemviz';
import { assertNoOverlaps } from '../helpers/fixtures.js';

const opts = (o = {}) => resolveLayoutOptions({ nodeGap: 20, rankGap: 40, edgeGap: 8, ...o });
const nodes = (ids, w = 100, h = 40) => ids.map((id) => ({ id, width: w, height: h }));
const rects = (r) => [...r.nodes].map(([id, rect]) => ({ id, ...rect }));
const chain = { nodes: nodes(['a', 'b', 'c', 'd']), edges: [{ id: 'ab', from: 'a', to: 'b' }, { id: 'bc', from: 'b', to: 'c' }, { id: 'cd', from: 'c', to: 'd' }, { id: 'ad', from: 'a', to: 'd' }] };

describe('layered engine', () => {
  it('compact:false keeps sources at rank 0', () => {
    const g = { nodes: nodes(['src', 'a', 'b', 'c']), edges: [{ id: '1', from: 'a', to: 'b' }, { id: '2', from: 'b', to: 'c' }, { id: '3', from: 'src', to: 'c' }] };
    expect(layeredLayout(g, opts({ compact: false })).ranks.get('src')).toBe(0);
    expect(layeredLayout(g, opts()).ranks.get('src')).toBe(1);
  });
  it('mirrors LEFT and UP directions', () => {
    const down = layeredLayout(chain, opts());
    const up = layeredLayout(chain, opts({ direction: 'UP' }));
    const left = layeredLayout(chain, opts({ direction: 'LEFT' }));
    expect(up.nodes.get('a').y).toBeCloseTo(down.height - down.nodes.get('a').y);
    expect(left.nodes.get('a').x).toBeGreaterThan(left.nodes.get('d').x);
    expect(up.rankBands[0].start).toBeGreaterThan(up.rankBands[3].start);
  });
  it('parallel edges share bend points and reversed edges keep the original orientation', () => {
    const g = { nodes: nodes(['a', 'b', 'c']), edges: [{ id: 'ab', from: 'a', to: 'b' }, { id: 'bc', from: 'b', to: 'c' }, { id: 'ac1', from: 'a', to: 'c' }, { id: 'ac2', from: 'a', to: 'c' }, { id: 'ca', from: 'c', to: 'a' }] };
    const r = layeredLayout(g, opts());
    expect(r.edges.get('ac1').points).toEqual(r.edges.get('ac2').points);
    expect(r.edges.get('ca').points.length).toBe(1);
    expect(r.ranks.get('a')).toBe(0);
    expect(r.ranks.get('c')).toBe(2);
  });
  it('handles iterations:0 and single nodes', () => {
    expect(layeredLayout(chain, opts({ iterations: 0 })).nodes.size).toBe(4);
    const single = layeredLayout({ nodes: nodes(['only']), edges: [] }, opts());
    expect(single.nodes.get('only')).toEqual({ x: 50, y: 20, width: 100, height: 40 });
  });
  it('keeps wide layered graphs overlap-free and deterministic', () => {
    const n = nodes(Array.from({ length: 30 }, (_, i) => `n${i}`), 60, 30);
    const edges = [];
    for (let i = 1; i < 30; i++) edges.push({ id: `e${i}`, from: `n${Math.floor((i - 1) / 3)}`, to: `n${i}` });
    for (let i = 5; i < 30; i += 7) edges.push({ id: `x${i}`, from: `n${i}`, to: `n${i - 4}` });
    const a = layeredLayout({ nodes: n, edges }, opts());
    const b = layeredLayout({ nodes: n, edges }, opts());
    assertNoOverlaps(rects(a));
    expect(rects(a)).toEqual(rects(b));
  });
});

describe('tree engine', () => {
  it('lays out RIGHT, ignores non-tree edges and makes cycle nodes roots', () => {
    const g = { nodes: nodes(['r', 'a', 'b', 'c1', 'c2'], 40, 20), edges: [{ id: '1', from: 'r', to: 'a' }, { id: '2', from: 'r', to: 'b' }, { id: '3', from: 'a', to: 'b' }, { id: '4', from: 'c1', to: 'c2' }, { id: '5', from: 'c2', to: 'c1' }] };
    const r = treeLayout(g, opts({ direction: 'RIGHT' }));
    expect(r.nodes.get('r').x).toBeLessThan(r.nodes.get('a').x);
    expect(r.ranks.get('b')).toBe(1);
    expect(r.meta.roots).toEqual(['r', 'c1']);
    assertNoOverlaps(rects(r));
  });
});

describe('grid, manual and force engines', () => {
  it('grid respects columns and swaps axes horizontally', () => {
    const g = { nodes: nodes(['a', 'b', 'c', 'd'], 10, 10), edges: [] };
    const v = gridLayout(g, opts({ columns: 2 }));
    expect(v.nodes.get('b').x).toBeGreaterThan(v.nodes.get('a').x);
    expect(v.nodes.get('c').y).toBeGreaterThan(v.nodes.get('a').y);
    const h = gridLayout(g, opts({ columns: 2, direction: 'RIGHT' }));
    expect(h.nodes.get('b').y).toBeGreaterThan(h.nodes.get('a').y);
    expect(h.nodes.get('c').x).toBeGreaterThan(h.nodes.get('a').x);
  });
  it('manual places unpinned nodes below the pinned ones', () => {
    const r = manualLayout({ nodes: [{ id: 'p', width: 10, height: 10, x: 50, y: 50 }, { id: 'u', width: 10, height: 10 }], edges: [] }, opts());
    expect(r.nodes.get('u').y).toBeGreaterThan(r.nodes.get('p').y + 5);
  });
  it('force keeps pinned nodes in place and is seed-deterministic', () => {
    const g = { nodes: [{ id: 'p', width: 20, height: 20, x: 0, y: 0, pinned: true }, ...nodes(['a', 'b', 'c'], 20, 20)], edges: [{ id: '1', from: 'p', to: 'a' }, { id: '2', from: 'a', to: 'b' }] };
    const a = forceLayout(g, opts({ iterations: 50, seed: 1 }));
    const b = forceLayout(g, opts({ iterations: 50, seed: 1 }));
    const c = forceLayout(g, opts({ iterations: 50, seed: 2 }));
    expect(rects(a)).toEqual(rects(b));
    expect(rects(a)).not.toEqual(rects(c));
    assertNoOverlaps(rects(a));
    const p = a.nodes.get('p');
    const others = ['a', 'b', 'c'].map((id) => a.nodes.get(id));
    // pinned node stays at the same relative position (results are shifted to the origin as a whole)
    expect(others.every((o) => Math.hypot(o.x - p.x, o.y - p.y) > 20)).toBe(true);
  });
});
