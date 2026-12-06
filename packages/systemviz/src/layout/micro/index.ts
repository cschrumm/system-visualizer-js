// SPDX-License-Identifier: Apache-2.0
import { treeLayout } from '../engines/tree.js';
import type { LayoutOptions, MicroLayout, Rect } from '../types.js';
import type { PositionedItem } from '../scene.js';
import type { NodeModel } from '../../model/normalize.js';

/**
 * Micro layouts for data-structure primitives. Each returns the node size and
 * the items (frames, slots, tree nodes) positioned relative to the node center.
 */

const ITEM_H = 18;
const ITEM_W = 72;
const PAD = 8;
const HEADER = 18;
/** Most items drawn when no `capacity` is set; the rest are counted in `meta`. */
const MAX_VISIBLE = 12;
/** Gap between upright items, before scaling. */
const UP_GAP = 2;
/** Strip of an upright node's base in front of and behind its column (the label goes in front). */
const PLINTH_MARGIN = 16;

/**
 * Footprint of an `orthogonal` node: a fixed base under its column (`columnW`
 * wide, `columnD` deep) instead of the flat footprint, so it grows upward
 * only. The flat items, which the top view and the SVG renderer still draw,
 * are shrunk to fit it below the label strip along its back edge.
 */
function plinth(node: NodeModel, flatW: number, flatH: number, items: PositionedItem[], columnW: number, columnD: number) {
  const width = node.width ?? Math.max(96, columnW + PAD * 2);
  const height = node.height ?? columnD + PLINTH_MARGIN * 2;
  const f = Math.min(1, width / flatW, (height - HEADER) / flatH);
  if (f < 1) {
    for (const it of items) {
      it.x *= f;
      it.y = it.y * f + HEADER / 2;
      it.width *= f;
      it.height *= f;
    }
  }
  return { width, height };
}

/** Depth of an upright column: `max`, or less when an explicit node height leaves no room. */
function columnDepth(node: NodeModel, max: number) {
  return node.height != null ? Math.max(4, Math.min(max, node.height - PLINTH_MARGIN * 2)) : max;
}

/**
 * Scale for upright items whose unscaled column is `natural` high: 1 while it
 * fits the node's `uprightHeight` (else the layout's, else 0.7 × layerGap),
 * shrinking towards `uprightMinScale` (default 0.4) beyond it. Past that
 * floor the column grows, and the layout raises the layers above it.
 */
export function uprightScale(node: NodeModel, options: LayoutOptions, natural: number): number {
  const gap = options.layerGap > 0 ? options.layerGap : 160;
  const limit = node.uprightHeight ?? options.uprightHeight ?? 0.7 * gap;
  const min = Math.min(1, Math.max(0, node.uprightMinScale ?? options.uprightMinScale ?? 0.4));
  if (natural <= 0 || natural <= limit) return 1;
  return Math.max(min, limit / natural);
}

/**
 * Normalize an item list (`['a', 'b']` or `[{ id, label }]`).
 */
export function normalizeItems(items: any[] | undefined): { id: string, label: string, data: any }[] {
  return (items ?? []).map((it, i) => {
    if (it && typeof it === 'object') return { id: String(it.id ?? i), label: String(it.label ?? it.id ?? i), data: it };
    return { id: String(it ?? i), label: String(it ?? i), data: it };
  });
}

/**
 * Stack: frames stacked bottom-up. `capacity` is optional: when set, the height
 * is fixed at that many frames, so push/pop never change the node size; when
 * not set, the stack grows with its frames (up to 12 drawn, the rest counted
 * in `meta.hidden`). Upright, the frames form a column on the base box with
 * the top of the stack highest, so `pop` takes the top frame off.
 */
export const stackMicroLayout: MicroLayout = (node, ctx) => {
  const items = normalizeItems(node.items);
  const visible = node.capacity ? node.capacity : Math.max(1, Math.min(MAX_VISIBLE, items.length));
  const width = node.width ?? Math.max(ITEM_W + PAD * 2, 96);
  const height = node.height ?? HEADER + PAD + visible * (ITEM_H + 2) + PAD;
  const out: PositionedItem[] = [];
  const bottom = height / 2 - PAD;
  const shown = items.slice(-visible);
  const hidden = items.length - shown.length;
  // upright: sized for the capacity when there is one, so frames keep their size as the stack fills
  const s = uprightScale(node, ctx.options, visible * (ITEM_H + UP_GAP) - UP_GAP);
  const upDepth = columnDepth(node, 36);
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
      upright: { x: 0, rise: i * (ITEM_H + UP_GAP) * s, width: width - PAD * 2, height: ITEM_H * s, depth: upDepth },
    });
  });
  const rise = shown.length ? (shown.length * (ITEM_H + UP_GAP) - UP_GAP) * s : 0;
  const size = ctx.orthogonal ? plinth(node, width, height, out, width - PAD * 2, upDepth) : { width, height };
  // `overflow` is the same count under the name queues use, so renderers draw one "+n" badge for both
  return { ...size, depth: node.depth ?? 24, items: out, rise, meta: { hidden, overflow: hidden, top: shown.length ? shown[shown.length - 1].id : null, scale: s } };
};

/**
 * Queue: horizontal slots, the head of the queue on the exit side. `capacity`
 * is optional: when set, the empty slots up to it are drawn as ghosts so the
 * free room is visible (and `enqueue` overflows past it); when not set, the
 * queue is unbounded and draws one slot per item (up to 12, the rest counted
 * in `meta.overflow`), or a single ghost slot when empty. Upright, the slots
 * form a column on the base box with the head at the bottom: `dequeue` takes
 * the bottom item and the ones above move down; `enqueue` adds on top, below
 * the ghost slots of the free capacity.
 */
export const queueMicroLayout: MicroLayout = (node, ctx) => {
  const items = normalizeItems(node.items);
  const capacity = node.capacity ?? 0;
  const slots = Math.max(1, Math.min(MAX_VISIBLE, capacity > 0 ? capacity : items.length));
  let slotW = 14;
  let step = slotW + 3;
  const width = node.width ?? Math.max(96, PAD * 2 + slots * step);
  const height = node.height ?? HEADER + 36;
  const out: PositionedItem[] = [];
  // a flat queue given a wider explicit width spreads its slots over it: one cell per slot of the
  // capacity (or the 12 drawn at most), so slots keep their places as the queue fills
  const cells = capacity > 0 ? slots : MAX_VISIBLE;
  const spread = node.width != null && !ctx.orthogonal && (width - PAD * 2) / cells > step;
  if (spread) {
    step = (width - PAD * 2) / cells;
    slotW = Math.min(step - 3, slotW * 3);
  }
  const left = -width / 2 + PAD + (spread ? step / 2 : slotW / 2);
  const y = HEADER / 2;
  const upH = 14;
  const s = uprightScale(node, ctx.options, slots * (upH + UP_GAP) - UP_GAP);
  const upW = node.width != null ? Math.min(node.width - PAD * 2, 44) : 44;
  const upDepth = columnDepth(node, 28);
  for (let i = 0; i < slots; i++) {
    const it = items[i];
    out.push({
      id: it ? it.id : `__slot${i}`,
      label: it?.label,
      index: i,
      x: left + i * step,
      y,
      width: slotW,
      height: 22,
      depth: 10,
      ghost: !it,
      data: it?.data,
      upright: { x: 0, rise: i * (upH + UP_GAP) * s, width: upW, height: upH * s, depth: upDepth },
    });
  }
  const overflow = Math.max(0, items.length - slots);
  const fill = capacity > 0 ? Math.min(1, items.length / capacity) : items.length / slots;
  const rise = (slots * (upH + UP_GAP) - UP_GAP) * s;
  const size = ctx.orthogonal ? plinth(node, width, height, out, upW, upDepth) : { width, height };
  return { ...size, depth: node.depth ?? 20, items: out, rise, meta: { overflow, fill, depthCount: items.length, capacity, scale: s } };
};

/**
 * Topic / bus: a wide bar, optionally partitioned.
 */
export const topicMicroLayout: MicroLayout = (node) => {
  const partitions = Math.max(1, Number((node as any).partitions ?? 1));
  const width = node.width ?? Math.max(160, partitions * 28 + PAD * 2);
  const height = node.height ?? 28;
  const out: PositionedItem[] = [];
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
 */
export function expandTreePaths(items: any[] | undefined): any[] {
  const roots: any[] = [];
  const byPath = new Map<string, any>();
  for (const raw of items ?? []) {
    if (raw && typeof raw === 'object') {
      roots.push(raw);
      if (raw.id != null) byPath.set(String(raw.id), raw);
      continue;
    }
    const path = String(raw);
    const segments = path.split('/').filter(Boolean);
    let parent: any = null;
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
 * Upright, the tree grows up from the base box: the roots rest on it and each
 * level of children branches out above its parent.
 */
export const treeMicroLayout: MicroLayout = (node, ctx) => {
  const raw = (node as any).root ?? node.items;
  const root = expandTreePaths(Array.isArray(raw) ? raw : raw ? [raw] : []);
  const flat: { id: string, label: string, parent?: string, collapsed: boolean, data: any }[] = [];
  const links: { from: string, to: string }[] = [];
  const collapsedSet = new Set<string>((node as any).collapsed ?? []);
  const walk = (items: any[] | undefined, parent: string | undefined) => {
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
  // upright: the flat layout's DOWN axis becomes height, roots at the bottom
  const s = uprightScale(node, ctx.options, res.height);
  const upDepth = columnDepth(node, 14);
  let top = Infinity;
  for (const r of res.nodes.values()) top = Math.min(top, r.y - r.height / 2);
  const out: PositionedItem[] = flat.map((f) => {
    const r = res.nodes.get(f.id) as Rect;
    return {
      id: f.id, label: f.label, parent: f.parent, collapsed: f.collapsed,
      x: r.x - res.width / 2, y: HEADER / 2 + r.y - res.height / 2, width: nodeW, height: nodeH, depth: 8, data: f.data,
      upright: { x: r.x - res.width / 2, rise: (r.y - nodeH / 2 - top) * s, width: nodeW, height: nodeH * s, depth: upDepth },
    };
  });
  const rise = flat.length ? res.height * s : 0;
  const size = ctx.orthogonal ? plinth(node, width, height, out, res.width, upDepth) : { width, height };
  return { ...size, depth: node.depth ?? 12, items: out, rise, meta: { count: flat.length, scale: s } };
};
