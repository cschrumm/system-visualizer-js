// SPDX-License-Identifier: Apache-2.0
import { boundaryTowards, sidePoint, sideNormal } from './ports.js';

/**
 * Straight-line router: clips the center-to-center segment against both
 * rectangles and honours explicit ports.
 * @type {import('../types.js').Router}
 */
export const straightRouter = {
  id: 'straight',
  route(req) {
    const { from, to, fromPort, toPort } = req;
    if (req.selfLoop) {
      const s = Math.max(16, Math.min(from.width, from.height) * 0.4);
      return [
        { x: from.x + from.width / 2, y: from.y - s / 2 },
        { x: from.x + from.width / 2 + s, y: from.y - s },
        { x: from.x + from.width / 2 + s, y: from.y + s },
        { x: from.x + from.width / 2, y: from.y + s / 2 },
      ];
    }
    const offset = ((req.index ?? 0) - ((req.count ?? 1) - 1) / 2) * (req.options?.edgeGap ?? 12);
    const a = fromPort?.side ? sidePoint(from, fromPort.side, fromPort.position) : boundaryTowards(from, to);
    const b = toPort?.side ? sidePoint(to, toPort.side, toPort.position) : boundaryTowards(to, from);
    if (offset !== 0) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      a.x += nx * offset; a.y += ny * offset;
      b.x += nx * offset; b.y += ny * offset;
    }
    if (fromPort?.side || toPort?.side) {
      const pts = [a];
      if (fromPort?.side) {
        const n = sideNormal(fromPort.side);
        pts.push({ x: a.x + n.x * 12, y: a.y + n.y * 12 });
      }
      if (toPort?.side) {
        const n = sideNormal(toPort.side);
        pts.push({ x: b.x + n.x * 12, y: b.y + n.y * 12 });
      }
      pts.push(b);
      return pts;
    }
    return [a, b];
  },
};

/**
 * Polyline router: straight segments through the engine's bend points.
 * @type {import('../types.js').Router}
 */
export const polylineRouter = {
  id: 'polyline',
  route(req) {
    const via = req.via ?? [];
    if (!via.length || req.selfLoop) return straightRouter.route(req);
    const a = boundaryTowards(req.from, via[0]);
    const b = boundaryTowards(req.to, via[via.length - 1]);
    return [a, ...via.map((p) => ({ x: p.x, y: p.y })), b];
  },
};
