// SPDX-License-Identifier: Apache-2.0
import { treeLayout } from '../engines/tree.js';

/**
 * Micro layouts for data-structure primitives. Each returns the node size and
 * the items (frames, slots, tree nodes) positioned relative to the node center.
 *
 * @typedef {import('../types.js').MicroLayout} MicroLayout
 * @typedef {import('../scene.js').PositionedItem} PositionedItem
 */

const ITEM_H = 18;
const ITEM_W = 72;
const PAD = 8;
const HEADER = 18;
/** Most items drawn when no `capacity` is set; the rest are counted in `meta`. */
const MAX_VISIBLE = 12;

/**
 * Normalize an item list (`['a', 'b']` or `[{ id, label }]`).
 * @param {any[] | undefined} items
 * @returns {{ id: string, label: string, data: any }[]}
 */
export function normalizeItems(items) {
  return (items ?? []).map((it, i) => {
    if (it && typeof it === 'object') return { id: String(it.id ?? i), label: String(it.label ?? it.id ?? i), data: it };
    return { id: String(it ?? i), label: String(it ?? i), data: it };
  });
}

/**
 * Stack: frames stacked bottom-up. `capacity` is optional: when set, the height
 * is fixed at that many frames, so push/pop never change the node size; when
 * not set, the stack grows with its frames (up to 12 drawn, the rest counted
 * in `meta.hidden`).
 * @type {MicroLayout}
 */
export const stackMicroLayout = (node) => {
  const items = normalizeItems(node.items);
  const visible = node.capacity ? node.capacity : Math.max(1, Math.min(MAX_VISIBLE, items.length));
  const width = node.width ?? Math.max(ITEM_W + PAD * 2, 96);
  const height = node.height ?? HEADER + PAD + visible * (ITEM_H + 2) + PAD;
  /** @type {PositionedItem[]} */
  const out = [];
  const bottom = height / 2 - PAD;
  const shown = items.slice(-visible);
  const hidden = items.length - shown.length;
  shown.forEach((it, i) => {
    out.push({
      id: it.id,
      label: it.label,
      index: items.length - shown.length + i,
      x: 0,
      y: bottom - (i + 0.5) * (ITEM_H + 2),
      width: width - PAD * 2,
      height: ITEM_H,
      depth: 6,
      data: it.data,
    });
  });
  return { width, height, depth: node.depth ?? 24, items: out, meta: { hidden, top: shown.length ? shown[shown.length - 1].id : null } };
};

/**
 * Queue: horizontal slots, the head of the queue on the exit side. `capacity`
 * is optional: when set, the empty slots up to it are drawn as ghosts so the
 * free room is visible (and `enqueue` overflows past it); when not set, the
 * queue is unbounded and draws one slot per item (up to 12, the rest counted
 * in `meta.overflow`), or a single ghost slot when empty.
 * @type {MicroLayout}
 */
export const queueMicroLayout = (node) => {
  const items = normalizeItems(node.items);
  const capacity = node.capacity ?? 0;
  const slots = Math.max(1, Math.min(MAX_VISIBLE, capacity > 0 ? capacity : items.length));
  const slotW = 14;
  const width = node.width ?? Math.max(96, PAD * 2 + slots * (slotW + 3));
  const height = node.height ?? HEADER + 36;
  /** @type {PositionedItem[]} */
  const out = [];
  const left = -width / 2 + PAD + slotW / 2;
  const y = HEADER / 2;
  for (let i = 0; i < slots; i++) {
    const it = items[i];
    out.push({
      id: it ? it.id : `__slot${i}`,
      label: it?.label,
      index: i,
      x: left + i * (slotW + 3),
      y,
      width: slotW,
      height: 22,
      depth: 10,
      ghost: !it,
      data: it?.data,
    });
  }
  const overflow = Math.max(0, items.length - slots);
  const fill = capacity > 0 ? Math.min(1, items.length / capacity) : items.length / slots;
  return { width, height, depth: node.depth ?? 20, items: out, meta: { overflow, fill, depthCount: items.length, capacity } };
};

/**
 * Topic / bus: a wide bar, optionally partitioned.
 * @type {MicroLayout}
 */
export const topicMicroLayout = (node) => {
  const partitions = Math.max(1, Number(/** @type {any} */ (node).partitions ?? 1));
  const width = node.width ?? Math.max(160, partitions * 28 + PAD * 2);
  const height = node.height ?? 28;
  /** @type {PositionedItem[]} */
  const out = [];
  if (partitions > 1) {
    const w = (width - PAD * 2) / partitions - 3;
    for (let i = 0; i < partitions; i++) {
      out.push({ id: `p${i}`, label: String(i), index: i, x: -width / 2 + PAD + i * (w + 3) + w / 2, y: 0, width: w, height: height - 10, depth: 6, ghost: true });
    }
  }
  return { width, height, depth: node.depth ?? 16, items: out, meta: { partitions } };
};

/**
 * Expand path strings (`"app/db/pool"`) into nested `{ id, label, children }`
 * items; objects are kept as they are. Ids are the full paths.
 * @param {any[] | undefined} items
 * @returns {any[]}
 */
export function expandTreePaths(items) {
  /** @type {any[]} */
  const roots = [];
  /** @type {Map<string, any>} */
  const byPath = new Map();
  for (const raw of items ?? []) {
    if (raw && typeof raw === 'object') {
      roots.push(raw);
      if (raw.id != null) byPath.set(String(raw.id), raw);
      continue;
    }
    const path = String(raw);
    const segments = path.split('/').filter(Boolean);
    let parent = null;
    let acc = '';
    for (const seg of segments) {
      acc = acc ? `${acc}/${seg}` : seg;
      let node = byPath.get(acc);
      if (!node) {
        node = { id: acc, label: seg, children: [] };
        byPath.set(acc, node);
        if (parent) (parent.children ??= []).push(node);
        else roots.push(node);
      }
      parent = node;
    }
  }
  return roots;
}

/**
 * Tree: a tidy tree of `node.items` (nested `{ id, label, children }` or path
 * strings like `"app/db/pool"`) laid out inside the node; collapsed subtrees are hidden.
 * @type {MicroLayout}
 */
export const treeMicroLayout = (node, ctx) => {
  const raw = /** @type {any} */ (node).root ?? node.items;
  const root = expandTreePaths(Array.isArray(raw) ? raw : raw ? [raw] : []);
  /** @type {{ id: string, label: string, parent?: string, collapsed: boolean, data: any }[]} */
  const flat = [];
  /** @type {{ from: string, to: string }[]} */
  const links = [];
  const collapsedSet = new Set(/** @type {any} */ (node).collapsed ?? []);
  const walk = (items, parent) => {
    for (const raw of items ?? []) {
      const it = raw && typeof raw === 'object' ? raw : { id: String(raw), label: String(raw) };
      const id = String(it.id ?? it.label);
      const collapsed = collapsedSet.has(id) || Boolean(it.collapsed);
      flat.push({ id, label: String(it.label ?? id), parent, collapsed, data: it });
      if (parent) links.push({ from: parent, to: id });
      if (!collapsed) walk(it.children, id);
    }
  };
  walk(root, undefined);
  const nodeW = 40;
  const nodeH = 20;
  const res = treeLayout(
    { nodes: flat.map((f) => ({ id: f.id, width: nodeW, height: nodeH })), edges: links.map((l, i) => ({ id: `t${i}`, from: l.from, to: l.to })) },
    { ...ctx.options, direction: 'DOWN', nodeGap: 10, rankGap: 18 },
  );
  const width = node.width ?? Math.max(120, res.width + PAD * 2);
  const height = node.height ?? Math.max(60, HEADER + res.height + PAD * 2);
  /** @type {PositionedItem[]} */
  const out = flat.map((f) => {
    const r = /** @type {import('../types.js').Rect} */ (res.nodes.get(f.id));
    return { id: f.id, label: f.label, parent: f.parent, collapsed: f.collapsed, x: r.x - res.width / 2, y: HEADER / 2 + r.y - res.height / 2, width: nodeW, height: nodeH, depth: 8, data: f.data };
  });
  return { width, height, depth: node.depth ?? 12, items: out, meta: { count: flat.length } };
};
