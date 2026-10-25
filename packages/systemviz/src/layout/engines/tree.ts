// SPDX-License-Identifier: Apache-2.0
import { makeTransform } from './transform.js';
import type { LayoutEngine, LayoutGraph, LayoutOptions, LayoutResult } from '../types.js';

/**
 * Tidy tree layout (Buchheim, Jünger & Leipert's linear-time version of
 * Walker's algorithm) for trees and forests with variable node widths.
 * Non-tree edges are ignored for placement; a BFS spanning forest is used.
 */

export interface TNode {
  id: string;
  w: number;
  h: number;
  parent: TNode | null;
  children: TNode[];
  depth: number;
  /** index among siblings */
  number: number;
  prelim: number;
  mod: number;
  change: number;
  shift: number;
  thread: TNode | null;
  ancestor: TNode;
  x: number;
  y: number;
}

/** A fresh tree node whose `ancestor` points at itself. */
function tnode(id: string, w: number, h: number, children: TNode[], depth: number): TNode {
  const t = { id, w, h, parent: null, children, depth, number: 0, prelim: 0, mod: 0, change: 0, shift: 0, thread: null, x: 0, y: 0 } as Omit<TNode, 'ancestor'> as TNode;
  t.ancestor = t;
  return t;
}

export function treeLayout(graph: LayoutGraph, options: LayoutOptions): LayoutResult {
  const direction = (options.direction ?? 'DOWN').toUpperCase();
  const horizontal = direction === 'RIGHT' || direction === 'LEFT';
  const nodeGap = options.nodeGap ?? 24;
  const rankGap = options.rankGap ?? 40;

  const byId = new Map<string, TNode>();
  for (const n of graph.nodes) {
    byId.set(n.id, tnode(n.id, horizontal ? n.height : n.width, horizontal ? n.width : n.height, [], 0));
  }
  // spanning forest by BFS from nodes without incoming tree edges
  const hasParent = new Set<string>();
  const out = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (!byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue;
    let list = out.get(e.from);
    if (!list) out.set(e.from, (list = []));
    list.push(e.to);
    hasParent.add(e.to);
  }
  const roots = graph.nodes.filter((n) => !hasParent.has(n.id)).map((n) => byId.get(n.id) as TNode);
  const visited = new Set<string>();
  const queue = [...roots];
  for (const r of roots) visited.add(r.id);
  // nodes unreachable from any root (cycles) become roots too
  while (queue.length || visited.size < byId.size) {
    if (!queue.length) {
      const next = graph.nodes.find((n) => !visited.has(n.id));
      if (!next) break;
      const t = byId.get(next.id) as TNode;
      roots.push(t);
      visited.add(t.id);
      queue.push(t);
    }
    const n = queue.shift() as TNode;
    for (const cid of out.get(n.id) ?? []) {
      if (visited.has(cid)) continue;
      visited.add(cid);
      const c = byId.get(cid) as TNode;
      c.parent = n;
      c.depth = n.depth + 1;
      c.number = n.children.length;
      n.children.push(c);
      queue.push(c);
    }
  }
  // virtual root holding the forest
  const vroot = tnode('__root', 0, 0, roots, -1);
  roots.forEach((r, i) => {
    r.parent = vroot;
    r.number = i;
  });

  const sep = (a: TNode, b: TNode) => (a.w + b.w) / 2 + nodeGap;

  const leftSibling = (v: TNode): TNode | null => (v.parent && v.number > 0 ? v.parent.children[v.number - 1] : null);
  const nextLeft = (v: TNode): TNode | null => (v.children.length ? v.children[0] : v.thread);
  const nextRight = (v: TNode): TNode | null => (v.children.length ? v.children[v.children.length - 1] : v.thread);

  const moveSubtree = (wm: TNode, wp: TNode, shift: number) => {
    const subtrees = wp.number - wm.number;
    wp.change -= shift / subtrees;
    wp.shift += shift;
    wm.change += shift / subtrees;
    wp.prelim += shift;
    wp.mod += shift;
  };
  const ancestor = (vim: TNode, v: TNode, defaultAncestor: TNode) => (vim.ancestor.parent === v.parent ? vim.ancestor : defaultAncestor);
  const executeShifts = (v: TNode) => {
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
  const apportion = (v: TNode, defaultAncestor: TNode): TNode => {
    const w = leftSibling(v);
    if (!w) return defaultAncestor;
    let vip = v;
    let vop = v;
    let vim = w;
    let vom = (vip.parent as TNode).children[0];
    let sip = vip.mod;
    let sop = vop.mod;
    let sim = vim.mod;
    let som = vom.mod;
    let nr = nextRight(vim);
    let nl = nextLeft(vip);
    while (nr && nl) {
      vim = nr;
      vip = nl;
      vom = nextLeft(vom) as TNode;
      vop = nextRight(vop) as TNode;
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
  const firstWalk = (v: TNode): void => {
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
  const secondWalk = (v: TNode, m: number): void => {
    v.x = v.prelim + m;
    for (const c of v.children) secondWalk(c, m + v.mod);
  };
  firstWalk(vroot);
  secondWalk(vroot, -vroot.prelim);

  const nodes = [...byId.values()];
  const depthCount = nodes.length ? Math.max(...nodes.map((n) => n.depth)) + 1 : 0;
  const rowHeights = Array.from({ length: depthCount }, () => 0);
  for (const n of nodes) rowHeights[n.depth] = Math.max(rowHeights[n.depth], n.h);
  const bands: { start: number, end: number }[] = [];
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
  const ranks = new Map<string, number>();
  const rankBands: { start: number, end: number }[] = [];
  const result: LayoutResult = { nodes: new Map(), edges: new Map(), width: horizontal ? H : W, height: horizontal ? W : H, ranks, rankBands, meta: { engine: 'tree', roots: roots.map((r) => r.id) } };
  for (const n of nodes) {
    const p = tf(n.x - minX, n.y);
    result.nodes.set(n.id, { x: p.x, y: p.y, width: horizontal ? n.h : n.w, height: horizontal ? n.w : n.h });
    ranks.set(n.id, n.depth);
  }
  for (const b of bands) {
    if (direction === 'UP' || direction === 'LEFT') rankBands.push({ start: H - b.end, end: H - b.start });
    else rankBands.push({ start: b.start, end: b.end });
  }
  return result;
}

export const treeEngine: LayoutEngine = { id: 'tree', layout: treeLayout, capabilities: ['ranks'] };
