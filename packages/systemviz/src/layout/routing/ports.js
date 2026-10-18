// SPDX-License-Identifier: Apache-2.0

/**
 * @typedef {import('../types.js').Rect} Rect
 * @typedef {import('../../model/normalize.js').PortModel} PortModel
 */

/**
 * Point on the boundary of a rect for a given side and relative position.
 * @param {Rect} r
 * @param {'top'|'bottom'|'left'|'right'} side
 * @param {number} [position] 0..1 along the side (0.5 = middle)
 */
export function sidePoint(r, side, position = 0.5) {
  const t = position - 0.5;
  switch (side) {
    case 'top': return { x: r.x + t * r.width, y: r.y - r.height / 2 };
    case 'bottom': return { x: r.x + t * r.width, y: r.y + r.height / 2 };
    case 'left': return { x: r.x - r.width / 2, y: r.y + t * r.height };
    default: return { x: r.x + r.width / 2, y: r.y + t * r.height };
  }
}

/**
 * The side of `r` that faces point `p`.
 * @param {Rect} r
 * @param {{ x: number, y: number }} p
 * @returns {'top'|'bottom'|'left'|'right'}
 */
export function facingSide(r, p) {
  const dx = p.x - r.x;
  const dy = p.y - r.y;
  const ax = Math.abs(dx) / Math.max(1, r.width);
  const ay = Math.abs(dy) / Math.max(1, r.height);
  if (ax > ay) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'bottom' : 'top';
}

/**
 * Where a ray from the rect center towards `p` exits the rect.
 * @param {Rect} r
 * @param {{ x: number, y: number }} p
 */
export function boundaryTowards(r, p) {
  const dx = p.x - r.x;
  const dy = p.y - r.y;
  if (dx === 0 && dy === 0) return { x: r.x, y: r.y };
  const tx = dx !== 0 ? (r.width / 2) / Math.abs(dx) : Infinity;
  const ty = dy !== 0 ? (r.height / 2) / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  return { x: r.x + dx * t, y: r.y + dy * t };
}

/**
 * Outward normal for a side.
 * @param {'top'|'bottom'|'left'|'right'} side
 */
export function sideNormal(side) {
  switch (side) {
    case 'top': return { x: 0, y: -1 };
    case 'bottom': return { x: 0, y: 1 };
    case 'left': return { x: -1, y: 0 };
    default: return { x: 1, y: 0 };
  }
}

/**
 * Resolve an explicit port into a boundary point and its side.
 * @param {Rect} r
 * @param {PortModel | undefined} port
 * @param {{ x: number, y: number }} towards fallback target
 */
export function portPoint(r, port, towards) {
  const side = port?.side ?? facingSide(r, towards);
  return { side, point: sidePoint(r, side, port?.position ?? 0.5) };
}
