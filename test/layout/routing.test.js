import { describe, it, expect } from 'vitest';
import { routeOrthogonal, routeGeneric, orthogonalRouter, straightRouter, polylineRouter, simplifyPolyline, resolveLayoutOptions } from 'systemviz';
import { assertAxisAligned } from '../helpers/fixtures.js';

const options = resolveLayoutOptions({ edgeGap: 10, nodeGap: 30, rankGap: 60 });
const rect = (id, x, y, w = 100, h = 40) => ({ id, x, y, width: w, height: h });
const bands = [{ start: -20, end: 20 }, { start: 80, end: 120 }, { start: 180, end: 220 }];

describe('orthogonal router', () => {
  it('is axis aligned for ranked, same-rank and generic requests', () => {
    const ranked = routeOrthogonal({ from: rect('a', 0, 0), to: rect('b', 300, 200), options, fromRank: 0, toRank: 2, rankBands: bands, via: [{ x: 150, y: 100 }] });
    assertAxisAligned(ranked);
    expect(ranked[0]).toEqual({ x: 0, y: 20 });
    expect(ranked.some((p) => p.x === 150)).toBe(true);
    const same = routeOrthogonal({ from: rect('a', 0, 0), to: rect('b', 500, 0), options, fromRank: 0, toRank: 0, rankBands: bands });
    assertAxisAligned(same);
    expect(same.length).toBe(4);
    expect(same[1].y).toBe(50);
    const neighbours = routeOrthogonal({ from: rect('a', 0, 0), to: rect('b', 130, 0), options, fromRank: 0, toRank: 0, rankBands: bands });
    expect(neighbours).toEqual([{ x: 50, y: 0 }, { x: 80, y: 0 }]);
    assertAxisAligned(routeOrthogonal({ from: rect('a', 0, 0), to: rect('b', 50, 300), options }));
  });
  it('routes backward edges out of the back side', () => {
    const pts = routeOrthogonal({ from: rect('a', 0, 200), to: rect('b', 0, 0), options, fromRank: 2, toRank: 0, rankBands: bands });
    expect(pts[0]).toEqual({ x: 0, y: 180 });
    expect(pts[pts.length - 1]).toEqual({ x: 0, y: 20 });
  });
  it('offsets parallel edges symmetrically by edgeGap', () => {
    const base = { from: rect('a', 0, 0), to: rect('b', 0, 200), options, fromRank: 0, toRank: 1, rankBands: [{ start: -20, end: 20 }, { start: 180, end: 220 }], count: 3 };
    const ys = [0, 1, 2].map((index) => routeOrthogonal({ ...base, index })[1].y);
    expect(ys).toEqual([90, 100, 110]);
  });
  it('uses port sides with stubs along the normal', () => {
    const pts = routeOrthogonal({ from: rect('a', 0, 0), to: rect('b', 300, 0), options, fromPort: { id: 'o', side: 'top', position: 0.25 }, toPort: { id: 'i', side: 'bottom' } });
    expect(pts[0]).toEqual({ x: -25, y: -20 });
    expect(pts[1].y).toBeLessThan(pts[0].y);
    expect(pts[pts.length - 1]).toEqual({ x: 300, y: 20 });
    assertAxisAligned(pts);
  });
  it('routes around overlapping rectangles in generic mode', () => {
    const pts = routeGeneric(rect('a', 0, 0), rect('b', 20, 30), 0);
    assertAxisAligned(pts);
    expect(Math.max(...pts.map((p) => p.y))).toBeGreaterThan(50);
  });
  it('router simplifies collinear points and handles self loops', () => {
    const pts = orthogonalRouter.route({ from: rect('a', 0, 0), to: rect('b', 0, 300), options, fromRank: 0, toRank: 1, rankBands: [{ start: -20, end: 20 }, { start: 280, end: 320 }] });
    expect(pts).toEqual([{ x: 0, y: 20 }, { x: 0, y: 280 }]);
    const loop = orthogonalRouter.route({ from: rect('a', 0, 0), to: rect('a', 0, 0), options, selfLoop: true });
    expect(loop.length).toBe(4);
    expect(loop.every((p) => p.x >= 50)).toBe(true);
  });
});

describe('straight and polyline routers', () => {
  it('clips to the boundaries and offsets parallels perpendicular to the line', () => {
    const a = straightRouter.route({ from: rect('a', 0, 0), to: rect('b', 300, 0), options });
    expect(a).toEqual([{ x: 50, y: 0 }, { x: 250, y: 0 }]);
    const shifted = straightRouter.route({ from: rect('a', 0, 0), to: rect('b', 300, 0), options, index: 2, count: 3 });
    expect(shifted[0].y).toBeCloseTo(10);
    const ported = straightRouter.route({ from: rect('a', 0, 0), to: rect('b', 300, 0), options, fromPort: { id: 'p', side: 'top' } });
    expect(ported.length).toBe(3);
  });
  it('polyline passes through via points', () => {
    const pts = polylineRouter.route({ from: rect('a', 0, 0), to: rect('b', 0, 300), options, via: [{ x: 100, y: 150 }] });
    expect(pts[1]).toEqual({ x: 100, y: 150 });
    expect(pts.length).toBe(3);
  });
  it('simplifyPolyline removes duplicates and collinear points in 3D', () => {
    expect(simplifyPolyline([{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 0, z: 5 }, { x: 10, y: 0, z: 10 }])).toEqual([{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 10, y: 0, z: 10 }]);
  });
});
