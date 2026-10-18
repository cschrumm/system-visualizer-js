// SPDX-License-Identifier: Apache-2.0

/**
 * `layered` (a.k.a. `layered-lite`): a compact, dependency-free Sugiyama layout.
 *
 * 1. cycle breaking (DFS back-edge reversal)
 * 2. longest-path ranking with optional compaction towards successors
 * 3. dummy nodes for edges spanning several ranks
 * 4. barycenter ordering with transposition, keeping the best crossing count
 * 5. coordinate assignment by iterative median placement with block merging
 *
 * @typedef {import('../types.js').LayoutGraph} LayoutGraph
 * @typedef {import('../types.js').LayoutOptions} LayoutOptions
 * @typedef {import('../types.js').LayoutResult} LayoutResult
 */

/**
 * @typedef {object} LNode
 * @property {string} id
 * @property {number} w
 * @property {number} h
 * @property {boolean} dummy
 * @property {number} rank
 * @property {number} order
 * @property {number} x
 * @property {number} y
 * @property {LNode[]} preds
 * @property {LNode[]} succs
 * @property {string} [edgeId]  for dummies: the original edge
 * @property {number} [weight]
 */

/**
 * @param {LayoutGraph} graph
 * @param {LayoutOptions} options
 * @returns {LayoutResult}
 */
export function layeredLayout(graph, options) {
  const direction = (options.direction ?? 'DOWN').toUpperCase();
  const horizontal = direction === 'RIGHT' || direction === 'LEFT';
  const nodeGap = options.nodeGap ?? 40;
  const rankGap = options.rankGap ?? 60;
  const edgeGap = options.edgeGap ?? 12;
  const iterations = options.iterations ?? 12;
  const compact = options.compact ?? true;

  /** @type {Map<string, LNode>} */
  const byId = new Map();
  /** @type {LNode[]} */
  const real = [];
  for (const n of graph.nodes) {
    const ln = {
      id: n.id,
      w: horizontal ? n.height : n.width,
      h: horizontal ? n.width : n.height,
      dummy: false,
      rank: 0,
      order: 0,
      x: 0,
      y: 0,
      preds: [],
      succs: [],
      weight: n.weight ?? 1,
    };
    byId.set(n.id, ln);
    real.push(ln);
  }

  // ---- 1. collect simple edges (merge parallel, drop self loops)
  /** @type {Map<string, { from: LNode, to: LNode, ids: string[], weight: number }>} */
  const pairs = new Map();
  for (const e of graph.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b || a === b) continue;
    const key = `${a.id}\u0000${b.id}`;
    let p = pairs.get(key);
    if (!p) {
      p = { from: a, to: b, ids: [], weight: 0 };
      pairs.set(key, p);
    }
    p.ids.push(e.id);
    p.weight += e.weight ?? 1;
  }

  // ---- 2. cycle breaking via DFS
  /** @type {Map<string, { from: LNode, to: LNode, ids: string[], weight: number, reversed: boolean }>} */
  const dag = new Map();
  {
    /** @type {Map<LNode, { from: LNode, to: LNode, ids: string[], weight: number }[]>} */
    const out = new Map();
    for (const p of pairs.values()) {
      if (!out.has(p.from)) out.set(p.from, []);
      /** @type {any} */ (out.get(p.from)).push(p);
    }
    const state = new Map(); // 0 unvisited, 1 on stack, 2 done
    const visit = (v) => {
      state.set(v, 1);
      for (const p of out.get(v) ?? []) {
        const key = `${p.from.id}\u0000${p.to.id}`;
        const s = state.get(p.to) ?? 0;
        if (s === 1) {
          dag.set(key, { ...p, reversed: true });
        } else {
          dag.set(key, { ...p, reversed: false });
          if (s === 0) visit(p.to);
        }
      }
      state.set(v, 2);
    };
    // start from sources first for nicer results, then the rest
    const indeg = new Map(real.map((n) => [n, 0]));
    for (const p of pairs.values()) indeg.set(p.to, (indeg.get(p.to) ?? 0) + 1);
    const ordered = [...real].sort((a, b) => (indeg.get(a) ?? 0) - (indeg.get(b) ?? 0));
    for (const n of ordered) if ((state.get(n) ?? 0) === 0) visit(n);
  }
  for (const e of dag.values()) {
    const from = e.reversed ? e.to : e.from;
    const to = e.reversed ? e.from : e.to;
    from.succs.push(to);
    to.preds.push(from);
  }

  // ---- 3. ranking: longest path from sources, then compaction towards successors
  {
    /** @type {LNode[]} */
    const topo = [];
    const indeg = new Map(real.map((n) => [n, n.preds.length]));
    const queue = real.filter((n) => n.preds.length === 0);
    while (queue.length) {
      const n = /** @type {LNode} */ (queue.shift());
      topo.push(n);
      for (const s of n.succs) {
        indeg.set(s, /** @type {number} */ (indeg.get(s)) - 1);
        if (indeg.get(s) === 0) queue.push(s);
      }
    }
    for (const n of topo) n.rank = n.preds.length ? Math.max(...n.preds.map((p) => p.rank)) + 1 : 0;
    if (compact) {
      for (let i = topo.length - 1; i >= 0; i--) {
        const n = topo[i];
        if (n.succs.length && n.preds.length === 0) {
          n.rank = Math.min(...n.succs.map((s) => s.rank)) - 1;
        }
      }
      const min = Math.min(0, ...real.map((n) => n.rank));
      if (min < 0) for (const n of real) n.rank -= min;
    }
  }

  // ---- 4. dummy nodes for long edges
  /** @type {LNode[]} */
  const all = [...real];
  /** @type {Map<string, LNode[]>} edge pair key -> chain of dummies in DAG direction */
  const chains = new Map();
  for (const [key, e] of dag) {
    const from = e.reversed ? e.to : e.from;
    const to = e.reversed ? e.from : e.to;
    // remove the direct link, rebuild through dummies
    from.succs.splice(from.succs.indexOf(to), 1);
    to.preds.splice(to.preds.indexOf(from), 1);
    let prev = from;
    /** @type {LNode[]} */
    const chain = [];
    for (let r = from.rank + 1; r < to.rank; r++) {
      /** @type {LNode} */
      const d = { id: `__d_${key}_${r}`, w: edgeGap, h: 0, dummy: true, rank: r, order: 0, x: 0, y: 0, preds: [prev], succs: [], edgeId: e.ids[0], weight: e.weight };
      prev.succs.push(d);
      chain.push(d);
      all.push(d);
      prev = d;
    }
    prev.succs.push(to);
    to.preds.push(prev);
    chains.set(key, chain);
  }

  const rankCount = all.length ? Math.max(...all.map((n) => n.rank)) + 1 : 0;
  /** @type {LNode[][]} */
  const ranks = Array.from({ length: rankCount }, () => []);
  for (const n of all) ranks[n.rank].push(n);

  // ---- 5. ordering
  {
    // initial order: BFS from rank 0 following succs, preserving input order
    const placed = new Set();
    const initial = [];
    const queue = [...ranks[0] ?? []];
    while (queue.length) {
      const n = /** @type {LNode} */ (queue.shift());
      if (placed.has(n)) continue;
      placed.add(n);
      initial.push(n);
      for (const s of n.succs) if (!placed.has(s)) queue.push(s);
    }
    for (const n of all) if (!placed.has(n)) initial.push(n);
    for (const r of ranks) r.length = 0;
    for (const n of initial) {
      n.order = ranks[n.rank].length;
      ranks[n.rank].push(n);
    }

    const crossings = () => {
      let total = 0;
      for (let r = 0; r + 1 < ranks.length; r++) total += countCrossings(ranks[r], ranks[r + 1]);
      return total;
    };
    let best = crossings();
    let bestOrder = ranks.map((r) => [...r]);
    for (let it = 0; it < iterations && best > 0; it++) {
      const down = it % 2 === 0;
      if (down) for (let r = 1; r < ranks.length; r++) barycenterSort(ranks[r], 'preds');
      else for (let r = ranks.length - 2; r >= 0; r--) barycenterSort(ranks[r], 'succs');
      transpose(ranks);
      const c = crossings();
      if (c < best) {
        best = c;
        bestOrder = ranks.map((r) => [...r]);
      }
    }
    for (let r = 0; r < ranks.length; r++) {
      ranks[r] = bestOrder[r];
      ranks[r].forEach((n, i) => (n.order = i));
    }
  }

  // ---- 6. coordinates
  /** @type {number[]} */
  const rankHeights = ranks.map((r) => Math.max(0, ...r.map((n) => n.h)));
  /** @type {{ start: number, end: number }[]} */
  const bands = [];
  {
    let y = 0;
    for (let r = 0; r < ranks.length; r++) {
      const h = rankHeights[r];
      bands.push({ start: y, end: y + h });
      for (const n of ranks[r]) n.y = y + h / 2;
      y += h + rankGap;
    }
  }
  // initial x: sequential, each rank centered on the widest rank
  const rankWidths = ranks.map((r) => r.reduce((s, n) => s + n.w, 0) + Math.max(0, r.length - 1) * nodeGap);
  const maxWidth = Math.max(0, ...rankWidths);
  for (let r = 0; r < ranks.length; r++) {
    let x = (maxWidth - rankWidths[r]) / 2;
    for (const n of ranks[r]) {
      n.x = x + n.w / 2;
      x += n.w + nodeGap;
    }
  }
  const passes = Math.max(4, Math.min(24, iterations));
  for (let it = 0; it < passes; it++) {
    const down = it % 2 === 0;
    const from = it >= passes - 2 ? 'both' : down ? 'preds' : 'succs';
    const order = down ? ranks : [...ranks].reverse();
    for (const rank of order) {
      const desired = rank.map((n) => {
        const nb = from === 'both' ? [...n.preds, ...n.succs] : n[from];
        if (!nb.length) return n.x;
        const xs = nb.map((m) => m.x).sort((a, b) => a - b);
        const mid = xs.length >> 1;
        return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2;
      });
      placeRank(rank, desired, nodeGap);
    }
  }
  // shift so that min x == 0 (and keep y as is)
  let minX = Infinity;
  for (const n of all) minX = Math.min(minX, n.x - n.w / 2);
  if (!Number.isFinite(minX)) minX = 0;
  for (const n of all) n.x -= minX;
  let maxX = 0;
  for (const n of all) maxX = Math.max(maxX, n.x + n.w / 2);
  const totalH = bands.length ? bands[bands.length - 1].end : 0;

  // ---- 7. produce result in requested direction
  const W = maxX;
  const H = totalH;
  const tf = makeTransform(direction, W, H);
  /** @type {LayoutResult} */
  const result = { nodes: new Map(), edges: new Map(), width: horizontal ? H : W, height: horizontal ? W : H, ranks: new Map(), rankBands: [], meta: { engine: 'layered' } };
  for (const n of real) {
    const p = tf(n.x, n.y);
    result.nodes.set(n.id, { x: p.x, y: p.y, width: horizontal ? n.h : n.w, height: horizontal ? n.w : n.h });
    /** @type {Map<string, number>} */ (result.ranks).set(n.id, n.rank);
  }
  for (const b of bands) {
    if (direction === 'UP' || direction === 'LEFT') /** @type {any[]} */ (result.rankBands).push({ start: H - b.end, end: H - b.start });
    else /** @type {any[]} */ (result.rankBands).push({ start: b.start, end: b.end });
  }
  for (const [key, e] of dag) {
    const chain = chains.get(key) ?? [];
    const pts = chain.map((d) => tf(d.x, d.y));
    if (e.reversed) pts.reverse();
    for (const id of e.ids) /** @type {Map<string, any>} */ (result.edges).set(id, { points: pts });
  }
  return result;
}

/**
 * Sort a rank by the barycenter of neighbours in the adjacent rank.
 * Nodes without neighbours keep their relative position.
 * @param {LNode[]} rank
 * @param {'preds' | 'succs'} side
 */
function barycenterSort(rank, side) {
  const bary = new Map();
  for (const n of rank) {
    const nb = n[side];
    bary.set(n, nb.length ? nb.reduce((s, m) => s + m.order, 0) / nb.length : n.order);
  }
  rank.sort((a, b) => (bary.get(a) - bary.get(b)) || (a.order - b.order));
  rank.forEach((n, i) => (n.order = i));
}

/**
 * Greedy adjacent swaps that reduce crossings.
 * @param {LNode[][]} ranks
 */
function transpose(ranks) {
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 10) {
    improved = false;
    for (let r = 0; r < ranks.length; r++) {
      const rank = ranks[r];
      for (let i = 0; i + 1 < rank.length; i++) {
        const a = rank[i];
        const b = rank[i + 1];
        const before = localCrossings(ranks, r);
        rank[i] = b;
        rank[i + 1] = a;
        a.order = i + 1;
        b.order = i;
        const after = localCrossings(ranks, r);
        if (after < before) improved = true;
        else {
          rank[i] = a;
          rank[i + 1] = b;
          a.order = i;
          b.order = i + 1;
        }
      }
    }
  }
}

/** @param {LNode[][]} ranks @param {number} r */
function localCrossings(ranks, r) {
  let c = 0;
  if (r > 0) c += countCrossings(ranks[r - 1], ranks[r]);
  if (r + 1 < ranks.length) c += countCrossings(ranks[r], ranks[r + 1]);
  return c;
}

/**
 * Count edge crossings between two adjacent ranks (Barth et al. accumulation tree).
 * @param {LNode[]} upper
 * @param {LNode[]} lower
 */
function countCrossings(upper, lower) {
  /** @type {number[]} */
  const targets = [];
  for (const u of upper) {
    const t = u.succs.map((s) => s.order).sort((a, b) => a - b);
    for (const o of t) targets.push(o);
  }
  if (targets.length < 2) return 0;
  let size = 1;
  while (size < lower.length) size <<= 1;
  const tree = new Array(2 * size).fill(0);
  let cross = 0;
  for (const t of targets) {
    let idx = t + size;
    tree[idx]++;
    while (idx > 1) {
      if (idx % 2 === 0) cross += tree[idx + 1];
      idx >>= 1;
      tree[idx]++;
    }
  }
  return cross;
}

/**
 * Place the nodes of one rank as close as possible to their desired centers
 * while keeping their order and a minimum gap (block merging / averaging).
 * @param {LNode[]} rank
 * @param {number[]} desired
 * @param {number} gap
 */
export function placeRank(rank, desired, gap) {
  /** @type {{ nodes: LNode[], offsets: number[], width: number, left: number, sum: number }[]} */
  const blocks = [];
  for (let i = 0; i < rank.length; i++) {
    const n = rank[i];
    let block = { nodes: [n], offsets: [0], width: n.w, left: desired[i] - n.w / 2, sum: desired[i] - n.w / 2 };
    while (blocks.length) {
      const prev = blocks[blocks.length - 1];
      if (prev.left + prev.width + gap <= block.left) break;
      blocks.pop();
      const base = prev.width + gap;
      const offsets = [...prev.offsets, ...block.offsets.map((o) => o + base)];
      const nodes = [...prev.nodes, ...block.nodes];
      const sum = prev.sum + block.sum - block.nodes.length * base;
      block = { nodes, offsets, width: base + block.width, left: sum / nodes.length, sum };
    }
    blocks.push(block);
  }
  for (const b of blocks) {
    b.nodes.forEach((n, i) => {
      n.x = b.left + b.offsets[i] + n.w / 2;
    });
  }
}

/**
 * @param {string} direction
 * @param {number} W
 * @param {number} H
 * @returns {(x: number, y: number) => { x: number, y: number }}
 */
export function makeTransform(direction, W, H) {
  switch (direction) {
    case 'RIGHT': return (x, y) => ({ x: y, y: x });
    case 'LEFT': return (x, y) => ({ x: H - y, y: x });
    case 'UP': return (x, y) => ({ x, y: H - y });
    default: return (x, y) => ({ x, y });
  }
}

/** @type {import('../types.js').LayoutEngine} */
export const layeredEngine = { id: 'layered', layout: layeredLayout, capabilities: ['ranks', 'compound'] };
