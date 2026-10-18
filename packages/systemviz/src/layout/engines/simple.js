// SPDX-License-Identifier: Apache-2.0
import { createRandom } from '../../util/math.js';

/**
 * Small dependency-free engines: grid, manual (pinned coordinates) and a
 * basic force-directed layout for loose topologies.
 *
 * @typedef {import('../types.js').LayoutGraph} LayoutGraph
 * @typedef {import('../types.js').LayoutOptions} LayoutOptions
 * @typedef {import('../types.js').LayoutResult} LayoutResult
 */

/**
 * @param {LayoutGraph} graph
 * @param {LayoutOptions} options
 * @returns {LayoutResult}
 */
export function gridLayout(graph, options) {
  const n = graph.nodes.length;
  const nodeGap = options.nodeGap ?? 40;
  const rankGap = options.rankGap ?? 40;
  const horizontal = options.direction === 'RIGHT' || options.direction === 'LEFT';
  const columns = Math.max(1, options.columns ?? Math.ceil(Math.sqrt(n)));
  const cellW = Math.max(0, ...graph.nodes.map((x) => x.width));
  const cellH = Math.max(0, ...graph.nodes.map((x) => x.height));
  /** @type {LayoutResult} */
  const result = { nodes: new Map(), width: 0, height: 0, meta: { engine: 'grid' } };
  graph.nodes.forEach((node, i) => {
    const col = horizontal ? Math.floor(i / columns) : i % columns;
    const row = horizontal ? i % columns : Math.floor(i / columns);
    result.nodes.set(node.id, {
      x: col * (cellW + nodeGap) + cellW / 2,
      y: row * (cellH + rankGap) + cellH / 2,
      width: node.width,
      height: node.height,
    });
  });
  finish(result);
  return result;
}

/**
 * Uses `x`/`y` from the nodes as centers; nodes without coordinates fall back
 * to a grid placed under the pinned ones.
 * @param {LayoutGraph} graph
 * @param {LayoutOptions} options
 * @returns {LayoutResult}
 */
export function manualLayout(graph, options) {
  /** @type {LayoutResult} */
  const result = { nodes: new Map(), width: 0, height: 0, meta: { engine: 'manual' } };
  const unplaced = [];
  let maxY = 0;
  for (const n of graph.nodes) {
    if (typeof n.x === 'number' && typeof n.y === 'number') {
      result.nodes.set(n.id, { x: n.x, y: n.y, width: n.width, height: n.height });
      maxY = Math.max(maxY, n.y + n.height / 2);
    } else unplaced.push(n);
  }
  if (unplaced.length) {
    const g = gridLayout({ nodes: unplaced, edges: [] }, options);
    const offset = result.nodes.size ? maxY + (options.rankGap ?? 40) : 0;
    for (const [id, r] of g.nodes) result.nodes.set(id, { ...r, y: r.y + offset });
  }
  finish(result, false);
  return result;
}

/**
 * Fruchterman-Reingold style force layout with deterministic seeding and a
 * final overlap-removal pass. Good enough for loose topologies; use the
 * d3-force adapter for large graphs.
 * @param {LayoutGraph} graph
 * @param {LayoutOptions} options
 * @returns {LayoutResult}
 */
export function forceLayout(graph, options) {
  const nodes = graph.nodes;
  const n = nodes.length;
  /** @type {LayoutResult} */
  const result = { nodes: new Map(), width: 0, height: 0, meta: { engine: 'force' } };
  if (n === 0) return result;
  const rnd = createRandom(options.seed ?? 42);
  const gap = options.nodeGap ?? 40;
  const avg = nodes.reduce((s, x) => s + Math.max(x.width, x.height), 0) / n;
  const k = avg + gap;
  const area = k * k * n * 2;
  const R = Math.sqrt(area) / 2;
  const pos = nodes.map((x, i) => {
    const a = (i / n) * Math.PI * 2;
    return { x: typeof x.x === 'number' ? x.x : Math.cos(a) * R * 0.6 + (rnd() - 0.5), y: typeof x.y === 'number' ? x.y : Math.sin(a) * R * 0.6 + (rnd() - 0.5) };
  });
  const idx = new Map(nodes.map((x, i) => [x.id, i]));
  const links = graph.edges.map((e) => [idx.get(e.from), idx.get(e.to)]).filter(([a, b]) => a != null && b != null && a !== b);
  const iterations = options.iterations ?? 300;
  let temp = R / 4;
  const cool = temp / (iterations + 1);
  for (let it = 0; it < iterations; it++) {
    const disp = pos.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = pos[i].x - pos[j].x;
        let dy = pos[i].y - pos[j].y;
        let d = Math.sqrt(dx * dx + dy * dy) || 0.01;
        const f = (k * k) / d;
        dx /= d;
        dy /= d;
        disp[i].x += dx * f;
        disp[i].y += dy * f;
        disp[j].x -= dx * f;
        disp[j].y -= dy * f;
      }
    }
    for (const [a, b] of links) {
      const ia = /** @type {number} */ (a);
      const ib = /** @type {number} */ (b);
      let dx = pos[ia].x - pos[ib].x;
      let dy = pos[ia].y - pos[ib].y;
      const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const f = (d * d) / k;
      dx /= d;
      dy /= d;
      disp[ia].x -= dx * f;
      disp[ia].y -= dy * f;
      disp[ib].x += dx * f;
      disp[ib].y += dy * f;
    }
    for (let i = 0; i < n; i++) {
      if (nodes[i].pinned) continue;
      // gravity
      disp[i].x -= pos[i].x * 0.05;
      disp[i].y -= pos[i].y * 0.05;
      const d = Math.sqrt(disp[i].x ** 2 + disp[i].y ** 2) || 0.01;
      const m = Math.min(d, temp);
      pos[i].x += (disp[i].x / d) * m;
      pos[i].y += (disp[i].y / d) * m;
    }
    temp -= cool;
  }
  // overlap removal
  for (let pass = 0; pass < 50; pass++) {
    let moved = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const minDx = (nodes[i].width + nodes[j].width) / 2 + gap;
        const minDy = (nodes[i].height + nodes[j].height) / 2 + gap;
        const dx = pos[j].x - pos[i].x;
        const dy = pos[j].y - pos[i].y;
        if (Math.abs(dx) < minDx && Math.abs(dy) < minDy) {
          moved = true;
          const px = minDx - Math.abs(dx);
          const py = minDy - Math.abs(dy);
          if (px < py) {
            const s = (dx >= 0 ? 1 : -1) * px / 2;
            if (!nodes[i].pinned) pos[i].x -= s;
            if (!nodes[j].pinned) pos[j].x += s;
          } else {
            const s = (dy >= 0 ? 1 : -1) * py / 2;
            if (!nodes[i].pinned) pos[i].y -= s;
            if (!nodes[j].pinned) pos[j].y += s;
          }
        }
      }
    }
    if (!moved) break;
  }
  nodes.forEach((x, i) => result.nodes.set(x.id, { x: pos[i].x, y: pos[i].y, width: x.width, height: x.height }));
  finish(result);
  return result;
}

/**
 * Normalize a result so its bounding box starts at (0, 0) and set width/height.
 * @param {LayoutResult} result
 * @param {boolean} [shift]
 */
export function finish(result, shift = true) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of result.nodes.values()) {
    minX = Math.min(minX, r.x - r.width / 2);
    minY = Math.min(minY, r.y - r.height / 2);
    maxX = Math.max(maxX, r.x + r.width / 2);
    maxY = Math.max(maxY, r.y + r.height / 2);
  }
  if (!Number.isFinite(minX)) {
    result.width = 0;
    result.height = 0;
    return result;
  }
  if (shift) {
    for (const r of result.nodes.values()) {
      r.x -= minX;
      r.y -= minY;
    }
    if (result.edges) for (const e of result.edges.values()) for (const p of e.points) { p.x -= minX; p.y -= minY; }
    result.width = maxX - minX;
    result.height = maxY - minY;
  } else {
    result.width = maxX;
    result.height = maxY;
  }
  return result;
}

/** @type {import('../types.js').LayoutEngine} */
export const gridEngine = { id: 'grid', layout: gridLayout };
/** @type {import('../types.js').LayoutEngine} */
export const manualEngine = { id: 'manual', layout: manualLayout };
/** @type {import('../types.js').LayoutEngine} */
export const forceEngine = { id: 'force', layout: forceLayout };
