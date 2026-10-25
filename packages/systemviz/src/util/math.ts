// SPDX-License-Identifier: Apache-2.0

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export const clamp = (v: number, min: number, max: number): number => (v < min ? min : v > max ? max : v);

export const easeInOutCubic = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);

export const easeOutBack = (t: number): number => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

export const linear = (t: number): number => t;

export const easings: Record<string, (t: number) => number> = { linear, easeInOutCubic, easeOutCubic, easeOutBack };

/**
 * Deterministic pseudo random generator (mulberry32) so layouts are reproducible.
 */
export function createRandom(seed: number = 1): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Point = { x: number; y: number; z?: number };

/**
 * Euclidean distance between two points (2D or 3D).
 */
export function distance(a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = (b.z ?? 0) - (a.z ?? 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/**
 * Pre-computed arc-length table for a polyline so that a position can be
 * sampled at a parameter t in [0, 1] in O(log n).
 */
export class Polyline {
  points: Point[];
  /** cumulative lengths, same length as points */
  cumulative: number[];
  length: number;

  constructor(points: Point[]) {
    this.points = points;
    this.cumulative = new Array(points.length);
    let acc = 0;
    for (let i = 0; i < points.length; i++) {
      if (i > 0) acc += distance(points[i - 1], points[i]);
      this.cumulative[i] = acc;
    }
    this.length = acc;
  }

  /**
   * @param t in [0, 1]
   * @param out optional target to avoid allocations
   */
  at(t: number, out?: Point): Point {
    const pts = this.points;
    out = out ?? { x: 0, y: 0, z: 0 };
    if (pts.length === 0) return out;
    if (pts.length === 1 || this.length === 0) {
      out.x = pts[0].x;
      out.y = pts[0].y;
      out.z = pts[0].z ?? 0;
      return out;
    }
    const target = clamp(t, 0, 1) * this.length;
    let lo = 0;
    let hi = pts.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cumulative[mid] <= target) lo = mid;
      else hi = mid;
    }
    const segLen = this.cumulative[hi] - this.cumulative[lo];
    const u = segLen > 0 ? (target - this.cumulative[lo]) / segLen : 0;
    out.x = lerp(pts[lo].x, pts[hi].x, u);
    out.y = lerp(pts[lo].y, pts[hi].y, u);
    out.z = lerp(pts[lo].z ?? 0, pts[hi].z ?? 0, u);
    return out;
  }

  /**
   * Unit direction of the segment containing parameter t.
   */
  directionAt(t: number): { x: number; y: number; z: number } {
    const pts = this.points;
    if (pts.length < 2) return { x: 1, y: 0, z: 0 };
    const target = clamp(t, 0, 1) * this.length;
    let i = 1;
    while (i < pts.length - 1 && this.cumulative[i] < target) i++;
    const a = pts[i - 1];
    const b = pts[i];
    const len = distance(a, b) || 1;
    return { x: (b.x - a.x) / len, y: (b.y - a.y) / len, z: ((b.z ?? 0) - (a.z ?? 0)) / len };
  }
}

/**
 * Remove consecutive duplicate and collinear points from a polyline.
 */
export function simplifyPolyline<P extends Point>(points: P[]): P[] {
  const out: P[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 1e-6 && Math.abs(last.y - p.y) < 1e-6 && Math.abs((last.z ?? 0) - (p.z ?? 0)) < 1e-6) continue;
    out.push(p);
  }
  if (out.length < 3) return out;
  const res: P[] = [out[0]];
  for (let i = 1; i < out.length - 1; i++) {
    const a = res[res.length - 1];
    const b = out[i];
    const c = out[i + 1];
    const abx = b.x - a.x, aby = b.y - a.y, abz = (b.z ?? 0) - (a.z ?? 0);
    const bcx = c.x - b.x, bcy = c.y - b.y, bcz = (c.z ?? 0) - (b.z ?? 0);
    // cross product ~ 0 and same direction => collinear
    const cx = aby * bcz - abz * bcy;
    const cy = abz * bcx - abx * bcz;
    const cz = abx * bcy - aby * bcx;
    const dot = abx * bcx + aby * bcy + abz * bcz;
    if (Math.abs(cx) < 1e-6 && Math.abs(cy) < 1e-6 && Math.abs(cz) < 1e-6 && dot > 0) continue;
    res.push(b);
  }
  res.push(out[out.length - 1]);
  return res;
}
