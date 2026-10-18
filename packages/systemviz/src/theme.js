// SPDX-License-Identifier: Apache-2.0

/**
 * @typedef {object} Theme
 * @property {string} id
 * @property {string} background
 * @property {string} text
 * @property {string} muted
 * @property {{ fill: string, stroke: string, opacity: number }} layer
 * @property {{ fill: string, stroke: string, opacity: number }} group
 * @property {{ color: string, width: number, opacity: number }} edge
 * @property {{ color: string, size: number }} particle
 * @property {{ hot: string, error: string, scale: number }} heat
 * @property {{ fill: string, stroke: string }} item
 * @property {string} selection
 * @property {Record<string, string>} kinds   base color per node kind
 * @property {Record<string, string>} edgeKinds  base color per edge kind
 * @property {string} [font]
 */

/** @type {Theme} */
export const lightTheme = {
  id: 'light',
  background: '#f8fafc',
  text: '#0f172a',
  muted: '#64748b',
  layer: { fill: '#e2e8f0', stroke: '#cbd5e1', opacity: 0.35 },
  group: { fill: '#94a3b8', stroke: '#64748b', opacity: 0.12 },
  edge: { color: '#64748b', width: 1.5, opacity: 0.9 },
  particle: { color: '#0ea5e9', size: 4 },
  heat: { hot: '#f97316', error: '#ef4444', scale: 10 },
  item: { fill: '#ffffff', stroke: '#475569' },
  selection: '#2563eb',
  font: '13px system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
  kinds: {
    service: '#3b82f6',
    database: '#8b5cf6',
    cache: '#ec4899',
    queue: '#f59e0b',
    topic: '#f97316',
    bus: '#f97316',
    stack: '#14b8a6',
    tree: '#22c55e',
    box: '#64748b',
    client: '#0ea5e9',
    external: '#94a3b8',
    gateway: '#6366f1',
    function: '#84cc16',
    storage: '#a855f7',
    generic: '#64748b',
  },
  edgeKinds: {
    call: '#64748b',
    reply: '#94a3b8',
    publish: '#f59e0b',
    consume: '#f97316',
    enqueue: '#f59e0b',
    dequeue: '#f97316',
    push: '#14b8a6',
    pop: '#0d9488',
    error: '#ef4444',
    retry: '#eab308',
    read: '#8b5cf6',
    write: '#a855f7',
    stream: '#0ea5e9',
    generic: '#64748b',
  },
};

/** @type {Theme} */
export const darkTheme = {
  ...lightTheme,
  id: 'dark',
  background: '#0b1020',
  text: '#e2e8f0',
  muted: '#94a3b8',
  layer: { fill: '#1e293b', stroke: '#334155', opacity: 0.45 },
  group: { fill: '#64748b', stroke: '#94a3b8', opacity: 0.15 },
  edge: { color: '#94a3b8', width: 1.5, opacity: 0.9 },
  particle: { color: '#38bdf8', size: 4 },
  item: { fill: '#1e293b', stroke: '#cbd5e1' },
  selection: '#60a5fa',
};

/**
 * Resolve a theme from an id, a partial object (merged over light) or a full theme.
 * @param {string | Partial<Theme> | undefined} input
 * @param {Map<string, Theme>} [registryThemes]
 * @returns {Theme}
 */
export function resolveTheme(input, registryThemes) {
  if (!input) return lightTheme;
  if (typeof input === 'string') {
    const t = registryThemes?.get(input) ?? (input === 'dark' ? darkTheme : input === 'light' ? lightTheme : undefined);
    if (!t) throw new Error(`Unknown theme "${input}"`);
    return t;
  }
  const base = typeof input.id === 'string' && registryThemes?.get(input.id) ? registryThemes.get(input.id) : lightTheme;
  return {
    ...base,
    ...input,
    id: input.id ?? 'custom',
    layer: { ...base.layer, ...(input.layer ?? {}) },
    group: { ...base.group, ...(input.group ?? {}) },
    edge: { ...base.edge, ...(input.edge ?? {}) },
    particle: { ...base.particle, ...(input.particle ?? {}) },
    heat: { ...base.heat, ...(input.heat ?? {}) },
    item: { ...base.item, ...(input.item ?? {}) },
    kinds: { ...base.kinds, ...(input.kinds ?? {}) },
    edgeKinds: { ...base.edgeKinds, ...(input.edgeKinds ?? {}) },
  };
}
