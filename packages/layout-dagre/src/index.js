// SPDX-License-Identifier: Apache-2.0
import dagre from '@dagrejs/dagre';

/**
 * dagre adapter: translates the systemviz layout vocabulary to dagre options.
 * Parallel edges are collapsed into one before layout (dagre can throw on
 * three or more parallel edges) and the resulting points are shared.
 *
 * @typedef {import('systemviz').LayoutEngine} LayoutEngine
 */

const RANKDIR = { DOWN: 'TB', UP: 'BT', RIGHT: 'LR', LEFT: 'RL' };

/**
 * @param {{ ranker?: 'network-simplex' | 'tight-tree' | 'longest-path', align?: 'UL' | 'UR' | 'DL' | 'DR', acyclicer?: 'greedy' }} [opts]
 * @returns {LayoutEngine}
 */
export function dagreLayout(opts = {}) {
  return {
    id: 'dagre',
    capabilities: ['ranks', 'bends'],
    layout(graph, options) {
      const g = new dagre.graphlib.Graph({ multigraph: false, compound: false });
      g.setGraph({
        rankdir: RANKDIR[options.direction] ?? 'TB',
        nodesep: options.nodeGap,
        ranksep: options.rankGap,
        edgesep: options.edgeGap,
        marginx: 0,
        marginy: 0,
        ranker: opts.ranker ?? options.engineOptions?.ranker ?? 'network-simplex',
        acyclicer: opts.acyclicer ?? options.engineOptions?.acyclicer,
        align: opts.align ?? options.engineOptions?.align,
      });
      g.setDefaultEdgeLabel(() => ({}));
      for (const n of graph.nodes) g.setNode(n.id, { width: n.width, height: n.height });
      /** @type {Map<string, string[]>} */
      const groups = new Map();
      for (const e of graph.edges) {
        if (e.from === e.to) continue;
        const key = `${e.from}\u0000${e.to}`;
        if (!groups.has(key)) {
          groups.set(key, []);
          g.setEdge(e.from, e.to, { weight: e.weight ?? 1 });
        }
        /** @type {string[]} */ (groups.get(key)).push(e.id);
      }
      dagre.layout(g);
      /** @type {import('systemviz').LayoutResult} */
      const result = { nodes: new Map(), edges: new Map(), width: g.graph().width ?? 0, height: g.graph().height ?? 0, ranks: new Map(), meta: { engine: 'dagre' } };
      for (const id of g.nodes()) {
        const n = g.node(id);
        result.nodes.set(id, { x: n.x, y: n.y, width: n.width, height: n.height });
        if (typeof n.rank === 'number') /** @type {Map<string, number>} */ (result.ranks).set(id, n.rank);
      }
      // normalise ranks to 0..n and derive bands along the main axis
      const ranks = /** @type {Map<string, number>} */ (result.ranks);
      if (ranks.size) {
        const values = [...new Set(ranks.values())].sort((a, b) => a - b);
        const index = new Map(values.map((v, i) => [v, i]));
        for (const [id, r] of ranks) ranks.set(id, /** @type {number} */ (index.get(r)));
        const vertical = options.direction === 'DOWN' || options.direction === 'UP';
        /** @type {{ start: number, end: number }[]} */
        const bands = values.map(() => ({ start: Infinity, end: -Infinity }));
        for (const [id, r] of ranks) {
          const rect = /** @type {any} */ (result.nodes.get(id));
          const b = bands[r];
          const c = vertical ? rect.y : rect.x;
          const half = (vertical ? rect.height : rect.width) / 2;
          b.start = Math.min(b.start, c - half);
          b.end = Math.max(b.end, c + half);
        }
        bands.sort((a, b) => a.start - b.start);
        result.rankBands = bands;
        // re-index ranks by band order (UP/LEFT invert the numbering)
        const byStart = new Map(bands.map((b, i) => [b, i]));
        for (const [id] of ranks) {
          const rect = /** @type {any} */ (result.nodes.get(id));
          const c = vertical ? rect.y : rect.x;
          const band = bands.find((b) => c >= b.start - 1e-6 && c <= b.end + 1e-6);
          if (band) ranks.set(id, /** @type {number} */ (byStart.get(band)));
        }
      }
      for (const [key, ids] of groups) {
        const [from, to] = key.split('\u0000');
        const e = g.edge(from, to);
        const points = (e?.points ?? []).slice(1, -1).map((p) => ({ x: p.x, y: p.y }));
        for (const id of ids) /** @type {Map<string, any>} */ (result.edges).set(id, { points });
      }
      return result;
    },
  };
}

/**
 * Register the adapter as `dagre` on a registry.
 * @param {import('systemviz').Registry} registry
 * @param {Parameters<typeof dagreLayout>[0]} [opts]
 * @returns {LayoutEngine}
 */
export function registerDagre(registry, opts) {
  return registry.registerLayout(dagreLayout(opts));
}
