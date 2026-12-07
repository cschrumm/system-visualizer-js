// SPDX-License-Identifier: Apache-2.0
/**
 * Strict checks: catch typos and dangling references that the regular
 * validator lets through because the model format is open (extra properties
 * are allowed, unknown kinds fall back to `generic`, undeclared layers are
 * ignored). Run with `validateModel(model, { strict: true })`,
 * `parse(text, { strict: true })` or `viz.load(input, { strict: true })`.
 */
import type { ValidationIssue } from './schema.js';
import { EFFECT_SECTIONS } from './advanced.js';

/** The parts of a registry the strict checks read (a full `Registry` fits). */
export interface StrictRegistry {
  /** a kind's `schema` lists the extra node properties it reads (a queue's `deadLetter`, ...) */
  kinds: Map<string, { schema?: Record<string, unknown> } | unknown>;
  edgeKinds: Map<string, unknown>;
}

/**
 * Names registered by `createRegistry()`. Kept here as plain names so the DSL
 * entry does not pull in the registry (layouts, primitives, adapters); a test
 * keeps the lists in step with the registry.
 */
export const BUILTIN_NODE_KINDS: readonly string[] = ['service', 'database', 'cache', 'client', 'external', 'gateway', 'function', 'storage', 'generic', 'stack', 'queue', 'topic', 'bus', 'tree', 'box'];
export const BUILTIN_EDGE_KINDS: readonly string[] = ['call', 'reply', 'publish', 'consume', 'enqueue', 'dequeue', 'push', 'pop', 'move', 'error', 'retry', 'read', 'write', 'stream', 'generic'];

/** Extra node properties of the built-in kinds (their `schema` keys beyond the common node properties). */
export const BUILTIN_KIND_PROPERTIES: Readonly<Record<string, readonly string[]>> = {
  queue: ['deadLetter'],
  topic: ['partitions'],
  bus: ['partitions'],
  tree: ['collapsed'],
  box: ['children'],
};

/** free-form keys accepted on every element */
const COMMON = ['description', 'data', 'meta'];

/** Known properties per element type (the published schema plus the free-form keys). */
export const STRICT_KEYS = {
  model: new Set(['$schema', 'version', 'layers', 'nodes', 'edges', 'groups', 'styles', 'layout', 'view', 'advanced', 'title', ...COMMON]),
  layer: new Set(['id', 'z', 'label', ...COMMON]),
  node: new Set(['id', 'kind', 'label', 'layer', 'parent', 'width', 'height', 'depth', 'x', 'y', 'pinned', 'capacity', 'items', 'longRunning', 'orthogonal', 'uprightHeight', 'uprightMinScale', 'material', 'ports', 'style', ...COMMON]),
  edge: new Set(['id', 'from', 'to', 'kind', 'label', 'fromPort', 'toPort', 'bidirectional', 'weight', 'latency', 'material', 'style', ...COMMON]),
  group: new Set(['id', 'kind', 'label', 'layer', 'parent', 'children', 'collapsed', 'layout', 'style', 'x', 'y', 'pinned', 'width', 'height', ...COMMON]),
  advanced: new Set(['lights', 'materials', 'shadow', 'flags', ...EFFECT_SECTIONS, ...COMMON]),
};

/** Extension keys: `x-...` and `_...` are never reported. */
function isExtension(key: string): boolean {
  return key.startsWith('x-') || key.startsWith('_');
}

/** Edit distance counting a swap of neighbours as one edit (optimal string alignment), capped: `max + 1` once exceeded. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

/** `' (did you mean "x"?)'` for the closest candidate, or `''`. */
export function didYouMean(word: string, candidates: Iterable<string>): string {
  const lower = word.toLowerCase();
  const max = word.length <= 5 ? 1 : 2;
  let best: string | null = null;
  let bestD = max + 1;
  for (const c of candidates) {
    const d = c.toLowerCase() === lower ? 0 : distance(lower, c.toLowerCase(), max);
    if (d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best ? ` (did you mean "${best}"?)` : '';
}

/**
 * Strict issues of a model (expects the loose input shape: the JSON model or
 * the output of `parse()`). Structural problems (missing ids, bad types,
 * unknown edge endpoints) are reported by `validateModel()` itself; pass
 * `references: true` to also report unknown layers and parent groups (the DSL
 * parser does, as it runs without `validateModel()`).
 */
export function strictIssues(model: any, options: { registry?: StrictRegistry; references?: boolean } = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!model || typeof model !== 'object' || Array.isArray(model)) return issues;
  const err = (path: string, message: string) => issues.push({ path, message });
  const nodeKinds = new Set(options.registry ? options.registry.kinds.keys() : BUILTIN_NODE_KINDS);
  const edgeKinds = new Set(options.registry ? options.registry.edgeKinds.keys() : BUILTIN_EDGE_KINDS);
  // edge kinds that only exist through a style (`style audit color=red`) count as declared
  const styles = model.styles && typeof model.styles === 'object' ? Object.keys(model.styles) : [];
  for (const s of styles) edgeKinds.add(s.startsWith('edge.') ? s.slice(5) : s);

  const keys = (obj: any, allowed: Set<string>, path: string) => {
    for (const [k, v] of Object.entries(obj)) {
      const at = path ? `${path}.${k}` : k;
      if (v === undefined) err(at, `${k} is undefined`);
      else if (!allowed.has(k) && !isExtension(k)) err(at, `unknown property "${k}"${didYouMean(k, allowed)}`);
    }
  };
  keys(model, STRICT_KEYS.model, '');
  // a model wrapped in an envelope ({ model: {...} }, { scene: {...} }) is a common fetch mistake
  for (const [k, v] of Object.entries(model)) {
    if (!STRICT_KEYS.model.has(k) && v && typeof v === 'object' && !Array.isArray(v) && (Array.isArray((v as any).nodes) || Array.isArray((v as any).edges))) {
      const i = issues.findIndex((x) => x.path === k);
      if (i >= 0) issues[i].message += ` (it holds a model: load its "${k}" property instead)`;
    }
  }

  const list = (key: string): any[] => (Array.isArray(model[key]) ? model[key] : []);
  const layerIds = new Set(list('layers').map((l) => l?.id));
  const groupIds = new Set(list('groups').map((g) => g?.id));
  const layerRef = (el: any, path: string) => {
    if (el.layer != null && !layerIds.has(el.layer)) {
      // with declared layers validateModel already reports the reference
      if (layerIds.size === 0) err(`${path}.layer`, `unknown layer "${el.layer}" (no layers are declared)`);
      else if (options.references) err(`${path}.layer`, `unknown layer "${el.layer}"${didYouMean(String(el.layer), layerIds)}`);
    }
    if (options.references && el.parent != null && !groupIds.has(el.parent)) err(`${path}.parent`, `unknown group "${el.parent}"${didYouMean(String(el.parent), groupIds)}`);
  };

  list('layers').forEach((l, i) => {
    if (l && typeof l === 'object') keys(l, STRICT_KEYS.layer, `layers[${i}]`);
  });
  if (model.advanced && typeof model.advanced === 'object' && !Array.isArray(model.advanced)) keys(model.advanced, STRICT_KEYS.advanced, 'advanced');
  const kindKeys = (kind: unknown): Set<string> => {
    if (typeof kind !== 'string') return STRICT_KEYS.node;
    const def = options.registry?.kinds.get(kind) as { schema?: Record<string, unknown> } | undefined;
    const extra = options.registry ? Object.keys(def?.schema ?? {}) : BUILTIN_KIND_PROPERTIES[kind] ?? [];
    return extra.length ? new Set([...STRICT_KEYS.node, ...extra]) : STRICT_KEYS.node;
  };
  list('nodes').forEach((n, i) => {
    if (!n || typeof n !== 'object') return;
    const p = `nodes[${i}]`;
    keys(n, kindKeys(n.kind), p);
    if (typeof n.kind === 'string' && !nodeKinds.has(n.kind)) err(`${p}.kind`, `unknown node kind "${n.kind}"${didYouMean(n.kind, nodeKinds)}`);
    layerRef(n, p);
  });
  list('groups').forEach((g, i) => {
    if (!g || typeof g !== 'object') return;
    const p = `groups[${i}]`;
    keys(g, STRICT_KEYS.group, p);
    if (g.kind != null && g.kind !== 'group' && g.kind !== 'box') err(`${p}.kind`, `unknown group kind "${g.kind}" (expected "group" or "box")`);
    layerRef(g, p);
  });
  list('edges').forEach((e, i) => {
    if (!e || typeof e !== 'object') return;
    const p = `edges[${i}]`;
    keys(e, STRICT_KEYS.edge, p);
    if (typeof e.kind === 'string' && !edgeKinds.has(e.kind)) err(`${p}.kind`, `unknown edge kind "${e.kind}"${didYouMean(e.kind, edgeKinds)}`);
  });
  return issues;
}
