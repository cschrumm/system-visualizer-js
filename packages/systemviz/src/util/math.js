// SPDX-License-Identifier: Apache-2.0

/**
 * @param {number} a
 * @param {number} b
 * @param {number} t
 */
export const lerp = (a, b, t) => a + (b - a) * t;

/**
 * @param {number} v
 * @param {number} min
 * @param {number} max
 */
export const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);

/** @param {number} t */
export const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** @param {number} t */
export const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

/** @param {number} t */
export const easeOutBack = (t) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** @param {number} t */
export const linear = (t) => t;

/** @type {Record<string, (t: number) => number>} */
export const easings = { linear, easeInOutCubic, easeOutCubic, easeOutBack };

/**
 * Deterministic pseudo random generator (mulberry32) so layouts are reproducible.
 * @param {number} seed
 * @returns {() => number}
 */
export function createRandom(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @typedef {{ x: number, y: number, z?: number }} Point
 */

/**
 * Euclidean distance between two points (2D or 3D).
 * @param {Point} a
 * @param {Point} b
 */
export function distance(a, b) {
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
  /** @param {Point[]} points */
  constructor(points) {
    /** @type {Point[]} */
    this.points = points;
    /** @type {number[]} cumulative lengths, same length as points */
    this.cumulative = new Array(points.length);
    let acc = 0;
    for (let i = 0; i < points.length; i++) {
      if (i > 0) acc += distance(points[i - 1], points[i]);
      this.cumulative[i] = acc;
    }
    this.length = acc;
  }

  /**
   * @param {number} t in [0, 1]
   * @param {Point} [out] optional target to avoid allocations
   * @returns {Point}
   */
  at(t, out) {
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
   * @param {number} t
   */
  directionAt(t) {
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
 * @template {Point} P
 * @param {P[]} points
 * @returns {P[]}
 */
export function simplifyPolyline(points) {
  /** @type {P[]} */
  const out = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 1e-6 && Math.abs(last.y - p.y) < 1e-6 && Math.abs((last.z ?? 0) - (p.z ?? 0)) < 1e-6) continue;
    out.push(p);
  }
  if (out.length < 3) return out;
  /** @type {P[]} */
  const res = [out[0]];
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
