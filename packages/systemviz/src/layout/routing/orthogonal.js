// SPDX-License-Identifier: Apache-2.0
import { simplifyPolyline } from '../../util/math.js';
import { sidePoint, sideNormal, facingSide } from './ports.js';

/**
 * Orthogonal (Manhattan) edge router.
 *
 * - With rank information (layered / tree engines) edges leave the front side
 *   of a node, run through the channel between ranks, and pass through the
 *   engine's dummy positions, so long edges avoid intermediate nodes.
 * - Without rank information (grid, force, manual, cross-container edges) a
 *   generic Z/L route is used.
 * - Parallel edges are spread by `edgeGap` inside their channel.
 *
 * @typedef {import('../types.js').RouteRequest} RouteRequest
 * @typedef {{ x: number, y: number }} P
 */

/** @type {import('../types.js').Router} */
export const orthogonalRouter = {
  id: 'orthogonal',
  route(req) {
    const pts = routeOrthogonal(req);
    return simplifyPolyline(pts);
  },
};

/**
 * @param {RouteRequest} req
 * @returns {P[]}
 */
export function routeOrthogonal(req) {
  const { from, to, options } = req;
  const edgeGap = options?.edgeGap ?? 12;
  const count = req.count ?? 1;
  const offset = ((req.index ?? 0) - (count - 1) / 2) * edgeGap;

  if (req.selfLoop || from.id === to.id) {
    const s = Math.max(16, Math.min(from.width, from.height) * 0.4) + Math.abs(offset);
    const right = from.x + from.width / 2;
    return [
      { x: right, y: from.y - s / 2 },
      { x: right + s, y: from.y - s / 2 },
      { x: right + s, y: from.y + s / 2 },
      { x: right, y: from.y + s / 2 },
    ];
  }

  const direction = (options?.direction ?? 'DOWN').toUpperCase();
  const vertical = direction === 'DOWN' || direction === 'UP';
  const sign = direction === 'DOWN' || direction === 'RIGHT' ? 1 : -1;
  const hasRanks = typeof req.fromRank === 'number' && typeof req.toRank === 'number' && Array.isArray(req.rankBands) && req.rankBands.length > 0;

  // Explicit ports: stub out of the port then connect generically.
  if (req.fromPort?.side || req.toPort?.side) {
    return routeWithPorts(req, offset);
  }

  if (hasRanks && req.fromRank !== req.toRank) {
    return routeRanked(req, vertical, sign, offset);
  }
  if (hasRanks && req.fromRank === req.toRank) {
    return routeSameRank(req, vertical, sign, offset);
  }
  return routeGeneric(from, to, offset);
}

/** @param {P} p @param {boolean} vertical */
const cross = (p, vertical) => (vertical ? p.x : p.y);
/** @param {number} m @param {number} c @param {boolean} vertical @returns {P} */
const mk = (m, c, vertical) => (vertical ? { x: c, y: m } : { x: m, y: c });

/**
 * @param {RouteRequest} req
 * @param {boolean} vertical
 * @param {number} sign
 * @param {number} offset
 */
function routeRanked(req, vertical, sign, offset) {
  const { from, to } = req;
  const bands = /** @type {{ start: number, end: number }[]} */ (req.rankBands);
  const fromRank = /** @type {number} */ (req.fromRank);
  const toRank = /** @type {number} */ (req.toRank);
  const forward = (toRank - fromRank) * 1 > 0;
  const dirSign = forward ? sign : -sign; // travel direction along the main axis
  const exitSide = sideFor(vertical, dirSign);
  const enterSide = sideFor(vertical, -dirSign);
  const start = sidePoint(from, exitSide, 0.5);
  const end = sidePoint(to, enterSide, 0.5);

  // waypoints: [from, ...via, to] with their ranks
  const via = req.via ?? [];
  const step = forward ? 1 : -1;
  /** @type {{ c: number, rank: number }[]} */
  const way = [{ c: cross(start, vertical), rank: fromRank }];
  for (let i = 0; i < via.length; i++) way.push({ c: cross(via[i], vertical), rank: fromRank + step * (i + 1) });
  way.push({ c: cross(end, vertical), rank: toRank });

  /** @type {P[]} */
  const pts = [start];
  for (let i = 0; i + 1 < way.length; i++) {
    const a = way[i];
    const b = way[i + 1];
    const ch = channelBetween(bands, a.rank, b.rank, sign) + offset;
    pts.push(mk(ch, a.c, vertical));
    pts.push(mk(ch, b.c, vertical));
  }
  pts.push(end);
  return pts;
}

/**
 * Channel coordinate between two ranks (midpoint of the gap).
 * @param {{ start: number, end: number }[]} bands
 * @param {number} r1
 * @param {number} r2
 * @param {number} sign
 */
function channelBetween(bands, r1, r2, sign) {
  const lo = Math.min(r1, r2);
  const hi = Math.max(r1, r2);
  const a = bands[Math.min(lo, bands.length - 1)];
  const b = bands[Math.min(hi, bands.length - 1)];
  if (!a || !b) return 0;
  // bands are already in screen coordinates; for UP/LEFT the "higher" rank has smaller coordinates
  if (sign > 0) return (a.end + b.start) / 2;
  return (b.end + a.start) / 2;
}

/**
 * @param {boolean} vertical
 * @param {number} dirSign +1 towards bottom/right
 * @returns {'top'|'bottom'|'left'|'right'}
 */
function sideFor(vertical, dirSign) {
  if (vertical) return dirSign > 0 ? 'bottom' : 'top';
  return dirSign > 0 ? 'right' : 'left';
}

/**
 * @param {RouteRequest} req
 * @param {boolean} vertical
 * @param {number} sign
 * @param {number} offset
 */
function routeSameRank(req, vertical, sign, offset) {
  const { from, to } = req;
  const bands = /** @type {{ start: number, end: number }[]} */ (req.rankBands);
  const rank = /** @type {number} */ (req.fromRank);
  const fc = cross(from, vertical);
  const tc = cross(to, vertical);
  const fHalf = vertical ? from.width / 2 : from.height / 2;
  const tHalf = vertical ? to.width / 2 : to.height / 2;
  const gap = Math.abs(tc - fc) - fHalf - tHalf;
  const nodeGap = req.options?.nodeGap ?? 40;
  if (gap <= nodeGap * 1.5) {
    // neighbours: direct side-to-side segment
    const s = tc > fc ? (vertical ? 'right' : 'bottom') : (vertical ? 'left' : 'top');
    const e = tc > fc ? (vertical ? 'left' : 'top') : (vertical ? 'right' : 'bottom');
    const a = sidePoint(from, s, 0.5 + offset / (vertical ? from.height : from.width));
    const b = sidePoint(to, e, 0.5 + offset / (vertical ? to.height : to.width));
    return [a, b];
  }
  // go through the channel after this rank
  const band = bands[Math.min(rank, bands.length - 1)];
  const next = bands[rank + (sign > 0 ? 1 : -1)];
  const ch = next ? (sign > 0 ? (band.end + next.start) / 2 : (band.start + next.end) / 2) : (sign > 0 ? band.end + (req.options?.rankGap ?? 40) / 2 : band.start - (req.options?.rankGap ?? 40) / 2);
  const side = sideFor(vertical, sign);
  const a = sidePoint(from, side, 0.5);
  const b = sidePoint(to, side, 0.5);
  return [a, mk(ch + offset, cross(a, vertical), vertical), mk(ch + offset, cross(b, vertical), vertical), b];
}

/**
 * Generic Manhattan route between two rectangles without rank information.
 * @param {import('../types.js').Rect} from
 * @param {import('../types.js').Rect} to
 * @param {number} offset
 * @returns {P[]}
 */
export function routeGeneric(from, to, offset) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const gapX = Math.abs(dx) - (from.width + to.width) / 2;
  const gapY = Math.abs(dy) - (from.height + to.height) / 2;
  if (gapX >= gapY) {
    // leave horizontally
    const sx = dx >= 0 ? from.x + from.width / 2 : from.x - from.width / 2;
    const tx = dx >= 0 ? to.x - to.width / 2 : to.x + to.width / 2;
    const mx = (sx + tx) / 2 + offset;
    const sy = from.y + offset;
    const ty = to.y + offset;
    if (gapX < 0) {
      // overlapping in x: go around below/above
      const outX = Math.max(from.x + from.width / 2, to.x + to.width / 2) + 24 + Math.abs(offset);
      return [{ x: from.x + from.width / 2, y: sy }, { x: outX, y: sy }, { x: outX, y: ty }, { x: to.x + to.width / 2, y: ty }];
    }
    return [{ x: sx, y: sy }, { x: mx, y: sy }, { x: mx, y: ty }, { x: tx, y: ty }];
  }
  const sy = dy >= 0 ? from.y + from.height / 2 : from.y - from.height / 2;
  const ty = dy >= 0 ? to.y - to.height / 2 : to.y + to.height / 2;
  const my = (sy + ty) / 2 + offset;
  const sx = from.x + offset;
  const tx = to.x + offset;
  if (gapY < 0) {
    const outY = Math.max(from.y + from.height / 2, to.y + to.height / 2) + 24 + Math.abs(offset);
    return [{ x: sx, y: from.y + from.height / 2 }, { x: sx, y: outY }, { x: tx, y: outY }, { x: tx, y: to.y + to.height / 2 }];
  }
  return [{ x: sx, y: sy }, { x: sx, y: my }, { x: tx, y: my }, { x: tx, y: ty }];
}

/**
 * @param {RouteRequest} req
 * @param {number} offset
 * @returns {P[]}
 */
function routeWithPorts(req, offset) {
  const { from, to } = req;
  const stub = Math.max(8, (req.options?.rankGap ?? 40) / 4);
  const fs = req.fromPort?.side ?? facingSide(from, to);
  const ts = req.toPort?.side ?? facingSide(to, from);
  const a = sidePoint(from, fs, req.fromPort?.position ?? 0.5);
  const b = sidePoint(to, ts, req.toPort?.position ?? 0.5);
  const na = sideNormal(fs);
  const nb = sideNormal(ts);
  const a2 = { x: a.x + na.x * stub, y: a.y + na.y * stub };
  const b2 = { x: b.x + nb.x * stub, y: b.y + nb.y * stub };
  // connect a2 -> b2 with one or two bends, perpendicular to the stub directions
  /** @type {P[]} */
  const mid = [];
  if (na.x !== 0) {
    // horizontal stub out of from
    if (nb.x !== 0) {
      const mx = (a2.x + b2.x) / 2 + offset;
      mid.push({ x: mx, y: a2.y }, { x: mx, y: b2.y });
    } else {
      mid.push({ x: b2.x, y: a2.y });
    }
  } else if (nb.y !== 0) {
    const my = (a2.y + b2.y) / 2 + offset;
    mid.push({ x: a2.x, y: my }, { x: b2.x, y: my });
  } else {
    mid.push({ x: a2.x, y: b2.y });
  }
  return [a, a2, ...mid, b2, b];
}
