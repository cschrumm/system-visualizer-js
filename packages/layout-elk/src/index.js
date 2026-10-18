// SPDX-License-Identifier: Apache-2.0

/**
 * ELK adapter. elkjs is loaded lazily and only when the engine runs, so the
 * ~466 KB (gzipped) library is never part of your bundle unless you use it.
 *
 * In a browser, pass `workerUrl` (or `workerFactory`) so ELK runs in a real
 * Web Worker; the bundled `elkjs` build otherwise falls back to a fake,
 * in-process worker. In Node the in-process build is used automatically.
 *
 * ```js
 * import { elkLayout } from '@systemviz/layout-elk';
 * registry.registerLayout(elkLayout({
 *   workerUrl: new URL('elkjs/lib/elk-worker.min.js', import.meta.url),
 * }));
 * ```
 *
 * @typedef {import('systemviz').LayoutEngine} LayoutEngine
 * @typedef {import('systemviz').LayoutOptions} LayoutOptions
 */

const DIRECTION = { DOWN: 'DOWN', UP: 'UP', RIGHT: 'RIGHT', LEFT: 'LEFT' };
const ROUTING = { orthogonal: 'ORTHOGONAL', straight: 'POLYLINE', polyline: 'POLYLINE' };
const SIDE = { top: 'NORTH', bottom: 'SOUTH', left: 'WEST', right: 'EAST' };

/**
 * @typedef {object} ElkAdapterOptions
 * @property {any} [elk]  an existing ELK instance
 * @property {string | URL} [workerUrl]  URL of elkjs/lib/elk-worker.min.js for a real Web Worker
 * @property {(url: string) => Worker} [workerFactory]
 * @property {() => Promise<any>} [loader]  custom loader returning the ELK constructor
 * @property {Record<string, any>} [layoutOptions]  extra ELK layout options (take precedence)
 * @property {string} [algorithm]  ELK algorithm (default: layered)
 */

/**
 * Translate systemviz layout options to ELK options.
 * @param {LayoutOptions} options
 * @param {ElkAdapterOptions} adapter
 */
export function toElkOptions(options, adapter = {}) {
  return {
    'elk.algorithm': adapter.algorithm ?? 'layered',
    'elk.direction': DIRECTION[options.direction] ?? 'DOWN',
    'elk.edgeRouting': ROUTING[options.routing] ?? 'ORTHOGONAL',
    'elk.spacing.nodeNode': String(options.nodeGap),
    'elk.layered.spacing.nodeNodeBetweenLayers': String(options.rankGap),
    'elk.spacing.edgeEdge': String(options.edgeGap),
    'elk.spacing.edgeNode': String(Math.max(options.edgeGap, options.nodeGap / 2)),
    'elk.layered.spacing.edgeEdgeBetweenLayers': String(options.edgeGap),
    'elk.padding': `[top=${options.padding},left=${options.padding},bottom=${options.padding},right=${options.padding}]`,
    'elk.layered.cycleBreaking.strategy': 'GREEDY',
    'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
    'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
    'elk.portConstraints': 'FREE',
    ...(options.engineOptions ?? {}),
    ...(adapter.layoutOptions ?? {}),
  };
}

/**
 * @param {ElkAdapterOptions} [adapter]
 * @returns {LayoutEngine}
 */
export function elkLayout(adapter = {}) {
  /** @type {Promise<any> | null} */
  let instance = null;
  const getElk = async () => {
    if (adapter.elk) return adapter.elk;
    if (!instance) {
      instance = (async () => {
        if (adapter.loader) {
          const ELK = await adapter.loader();
          return new ELK();
        }
        const inBrowser = typeof window !== 'undefined' && typeof Worker !== 'undefined';
        if (inBrowser && (adapter.workerUrl || adapter.workerFactory)) {
          const mod = await import('elkjs/lib/elk-api.js');
          const ELK = /** @type {any} */ (mod.default ?? mod);
          const workerFactory = adapter.workerFactory ?? ((url) => new Worker(url));
          return new ELK({ workerFactory: () => workerFactory(String(adapter.workerUrl)) });
        }
        const mod = await import('elkjs/lib/elk.bundled.js');
        const ELK = /** @type {any} */ (mod.default ?? mod);
        return new ELK();
      })();
    }
    return instance;
  };

  return {
    id: 'elk',
    capabilities: ['ranks', 'ports', 'orthogonal', 'bends'],
    async layout(graph, options, signal) {
      const elk = await getElk();
      if (signal?.aborted) throw Object.assign(new Error('Layout aborted'), { name: 'AbortError' });
      const elkGraph = {
        id: 'root',
        layoutOptions: toElkOptions(options, adapter),
        children: graph.nodes.map((n) => ({
          id: n.id,
          width: n.width,
          height: n.height,
          ...(n.ports?.length
            ? {
                layoutOptions: { 'elk.portConstraints': 'FIXED_SIDE' },
                ports: n.ports.map((p) => ({ id: `${n.id}::${p.id}`, layoutOptions: { 'elk.port.side': SIDE[p.side ?? 'right'] } })),
              }
            : {}),
        })),
        edges: graph.edges
          .filter((e) => e.from !== e.to)
          .map((e) => ({
            id: e.id,
            sources: [e.fromPort ? `${e.from}::${e.fromPort}` : e.from],
            targets: [e.toPort ? `${e.to}::${e.toPort}` : e.to],
          })),
      };
      const out = await elk.layout(elkGraph);
      if (signal?.aborted) throw Object.assign(new Error('Layout aborted'), { name: 'AbortError' });
      /** @type {import('systemviz').LayoutResult} */
      const result = { nodes: new Map(), edges: new Map(), width: out.width ?? 0, height: out.height ?? 0, meta: { engine: 'elk' } };
      for (const c of out.children ?? []) {
        result.nodes.set(c.id, { x: c.x + c.width / 2, y: c.y + c.height / 2, width: c.width, height: c.height });
      }
      for (const e of out.edges ?? []) {
        const pts = [];
        for (const s of e.sections ?? []) {
          pts.push(s.startPoint, ...(s.bendPoints ?? []), s.endPoint);
        }
        /** @type {Map<string, any>} */ (result.edges).set(e.id, { points: pts.map((p) => ({ x: p.x, y: p.y })) });
      }
      return result;
    },
  };
}

/**
 * Router that uses the full ELK edge sections (start, bends, end) instead of
 * re-routing. Register it as `routing: 'elk'` next to the engine.
 * @type {import('systemviz').Router}
 */
export const elkRouter = {
  id: 'elk',
  route(req) {
    if (req.via && req.via.length >= 2) return req.via.map((p) => ({ x: p.x, y: p.y }));
    // fall back to a straight segment when ELK did not route this edge (e.g. cross-container)
    return [{ x: req.from.x, y: req.from.y }, { x: req.to.x, y: req.to.y }];
  },
};

/**
 * Register the engine as `elk` and the router on a registry.
 * @param {import('systemviz').Registry} registry
 * @param {ElkAdapterOptions} [adapter]
 */
export function registerElk(registry, adapter) {
  registry.registerLayout(elkLayout(adapter));
  if (!registry.routers.has('elk')) registry.registerRouter(elkRouter);
  return registry;
}
