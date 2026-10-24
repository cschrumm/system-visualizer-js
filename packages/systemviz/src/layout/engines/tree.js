// SPDX-License-Identifier: Apache-2.0
import { makeTransform } from './transform.js';

/**
 * Tidy tree layout (Buchheim, Jünger & Leipert's linear-time version of
 * Walker's algorithm) for trees and forests with variable node widths.
 * Non-tree edges are ignored for placement; a BFS spanning forest is used.
 *
 * @typedef {import('../types.js').LayoutGraph} LayoutGraph
 * @typedef {import('../types.js').LayoutOptions} LayoutOptions
 * @typedef {import('../types.js').LayoutResult} LayoutResult
 */

/**
 * @typedef {object} TNode
 * @property {string} id
 * @property {number} w
 * @property {number} h
 * @property {TNode | null} parent
 * @property {TNode[]} children
 * @property {number} depth
 * @property {number} number  index among siblings
 * @property {number} prelim
 * @property {number} mod
 * @property {number} change
 * @property {number} shift
 * @property {TNode | null} thread
 * @property {TNode} ancestor
 * @property {number} x
 * @property {number} y
 */

/**
 * @param {LayoutGraph} graph
 * @param {LayoutOptions} options
 * @returns {LayoutResult}
 */
export function treeLayout(graph, options) {
  const direction = (options.direction ?? 'DOWN').toUpperCase();
  const horizontal = direction === 'RIGHT' || direction === 'LEFT';
  const nodeGap = options.nodeGap ?? 24;
  const rankGap = options.rankGap ?? 40;

  /** @type {Map<string, TNode>} */
  const byId = new Map();
  for (const n of graph.nodes) {
    /** @type {any} */
    const t = { id: n.id, w: horizontal ? n.height : n.width, h: horizontal ? n.width : n.height, parent: null, children: [], depth: 0, number: 0, prelim: 0, mod: 0, change: 0, shift: 0, thread: null, x: 0, y: 0 };
    t.ancestor = t;
    byId.set(n.id, t);
  }
  // spanning forest by BFS from nodes without incoming tree edges
  const hasParent = new Set();
  /** @type {Map<string, string[]>} */
  const out = new Map();
  for (const e of graph.edges) {
    if (!byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue;
    if (!out.has(e.from)) out.set(e.from, []);
    /** @type {string[]} */ (out.get(e.from)).push(e.to);
    hasParent.add(e.to);
  }
  const roots = graph.nodes.filter((n) => !hasParent.has(n.id)).map((n) => /** @type {TNode} */ (byId.get(n.id)));
  const visited = new Set();
  const queue = [...roots];
  for (const r of roots) visited.add(r.id);
  // nodes unreachable from any root (cycles) become roots too
  while (queue.length || visited.size < byId.size) {
    if (!queue.length) {
      const next = graph.nodes.find((n) => !visited.has(n.id));
      if (!next) break;
      const t = /** @type {TNode} */ (byId.get(next.id));
      roots.push(t);
      visited.add(t.id);
      queue.push(t);
    }
    const n = /** @type {TNode} */ (queue.shift());
    for (const cid of out.get(n.id) ?? []) {
      if (visited.has(cid)) continue;
      visited.add(cid);
      const c = /** @type {TNode} */ (byId.get(cid));
      c.parent = n;
      c.depth = n.depth + 1;
      c.number = n.children.length;
      n.children.push(c);
      queue.push(c);
    }
  }
  // virtual root holding the forest
  /** @type {any} */
  const vroot = { id: '__root', w: 0, h: 0, parent: null, children: roots, depth: -1, number: 0, prelim: 0, mod: 0, change: 0, shift: 0, thread: null, x: 0, y: 0 };
  vroot.ancestor = vroot;
  roots.forEach((r, i) => {
    r.parent = vroot;
    r.number = i;
  });

  const sep = (a, b) => (a.w + b.w) / 2 + nodeGap;

  /** @param {TNode} v */
  const leftSibling = (v) => (v.parent && v.number > 0 ? v.parent.children[v.number - 1] : null);
  /** @param {TNode} v */
  const nextLeft = (v) => (v.children.length ? v.children[0] : v.thread);
  /** @param {TNode} v */
  const nextRight = (v) => (v.children.length ? v.children[v.children.length - 1] : v.thread);

  /** @param {TNode} wm @param {TNode} wp @param {number} shift */
  const moveSubtree = (wm, wp, shift) => {
    const subtrees = wp.number - wm.number;
    wp.change -= shift / subtrees;
    wp.shift += shift;
    wm.change += shift / subtrees;
    wp.prelim += shift;
    wp.mod += shift;
  };
  /** @param {TNode} vim @param {TNode} v @param {TNode} defaultAncestor */
  const ancestor = (vim, v, defaultAncestor) => (vim.ancestor.parent === v.parent ? vim.ancestor : defaultAncestor);
  /** @param {TNode} v */
  const executeShifts = (v) => {
    let shift = 0;
    let change = 0;
    for (let i = v.children.length - 1; i >= 0; i--) {
      const c = v.children[i];
      c.prelim += shift;
      c.mod += shift;
      change += c.change;
      shift += c.shift + change;
    }
  };
  /** @param {TNode} v @param {TNode} defaultAncestor */
  const apportion = (v, defaultAncestor) => {
    const w = leftSibling(v);
    if (!w) return defaultAncestor;
    let vip = v;
    let vop = v;
    let vim = w;
    let vom = /** @type {TNode} */ (vip.parent).children[0];
    let sip = vip.mod;
    let sop = vop.mod;
    let sim = vim.mod;
    let som = vom.mod;
    let nr = nextRight(vim);
    let nl = nextLeft(vip);
    while (nr && nl) {
      vim = nr;
      vip = nl;
      vom = /** @type {TNode} */ (nextLeft(vom));
      vop = /** @type {TNode} */ (nextRight(vop));
      vop.ancestor = v;
      const shift = vim.prelim + sim - (vip.prelim + sip) + sep(vim, vip);
      if (shift > 0) {
        moveSubtree(ancestor(vim, v, defaultAncestor), v, shift);
        sip += shift;
        sop += shift;
      }
      sim += vim.mod;
      sip += vip.mod;
      som += vom.mod;
      sop += vop.mod;
      nr = nextRight(vim);
      nl = nextLeft(vip);
    }
    if (nr && !nextRight(vop)) {
      vop.thread = nr;
      vop.mod += sim - sop;
    }
    if (nl && !nextLeft(vom)) {
      vom.thread = nl;
      vom.mod += sip - som;
      defaultAncestor = v;
    }
    return defaultAncestor;
  };
  /** @param {TNode} v */
  const firstWalk = (v) => {
    if (!v.children.length) {
      const w = leftSibling(v);
      v.prelim = w ? w.prelim + sep(w, v) : 0;
      return;
    }
    let defaultAncestor = v.children[0];
    for (const c of v.children) {
      firstWalk(c);
      defaultAncestor = apportion(c, defaultAncestor);
    }
    executeShifts(v);
    const first = v.children[0];
    const last = v.children[v.children.length - 1];
    const midpoint = (first.prelim + last.prelim) / 2;
    const w = leftSibling(v);
    if (w) {
      v.prelim = w.prelim + sep(w, v);
      v.mod = v.prelim - midpoint;
    } else {
      v.prelim = midpoint;
    }
  };
  /** @param {TNode} v @param {number} m */
  const secondWalk = (v, m) => {
    v.x = v.prelim + m;
    for (const c of v.children) secondWalk(c, m + v.mod);
  };
  firstWalk(vroot);
  secondWalk(vroot, -vroot.prelim);

  const nodes = [...byId.values()];
  const depthCount = nodes.length ? Math.max(...nodes.map((n) => n.depth)) + 1 : 0;
  const rowHeights = Array.from({ length: depthCount }, () => 0);
  for (const n of nodes) rowHeights[n.depth] = Math.max(rowHeights[n.depth], n.h);
  /** @type {{ start: number, end: number }[]} */
  const bands = [];
  let y = 0;
  for (let d = 0; d < depthCount; d++) {
    bands.push({ start: y, end: y + rowHeights[d] });
    y += rowHeights[d] + rankGap;
  }
  for (const n of nodes) n.y = bands[n.depth].start + rowHeights[n.depth] / 2;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x - n.w / 2);
    maxX = Math.max(maxX, n.x + n.w / 2);
  }
  if (!Number.isFinite(minX)) minX = maxX = 0;
  const W = maxX - minX;
  const H = bands.length ? bands[bands.length - 1].end : 0;
  const tf = makeTransform(direction, W, H);
  /** @type {LayoutResult} */
  const result = { nodes: new Map(), edges: new Map(), width: horizontal ? H : W, height: horizontal ? W : H, ranks: new Map(), rankBands: [], meta: { engine: 'tree', roots: roots.map((r) => r.id) } };
  for (const n of nodes) {
    const p = tf(n.x - minX, n.y);
    result.nodes.set(n.id, { x: p.x, y: p.y, width: horizontal ? n.h : n.w, height: horizontal ? n.w : n.h });
    /** @type {Map<string, number>} */ (result.ranks).set(n.id, n.depth);
  }
  for (const b of bands) {
    if (direction === 'UP' || direction === 'LEFT') /** @type {any[]} */ (result.rankBands).push({ start: H - b.end, end: H - b.start });
    else /** @type {any[]} */ (result.rankBands).push({ start: b.start, end: b.end });
  }
  return result;
}

/** @type {import('../types.js').LayoutEngine} */
export const treeEngine = { id: 'tree', layout: treeLayout, capabilities: ['ranks'] };
