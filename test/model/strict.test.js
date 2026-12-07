import { describe, it, expect } from 'vitest';
import { validateModel, createRegistry, createSystemViz, strictIssues, BUILTIN_NODE_KINDS, BUILTIN_EDGE_KINDS, BUILTIN_KIND_PROPERTIES, ModelError } from 'systemviz';
import { parse, validate, DslError } from 'systemviz/dsl';
import { demoModel, loadExampleScene } from '../helpers/fixtures.js';

const strict = (m, opts = {}) => validateModel(m, { strict: true, ...opts });
const messages = (r) => r.errors.map((e) => `${e.path}: ${e.message}`);

describe('validateModel({ strict: true })', () => {
  it('is off by default: the open format accepts extra keys and unknown kinds', () => {
    const m = { nodes: [{ id: 'a', kind: 'servce', lable: 'A' }] };
    expect(validateModel(m).valid).toBe(true);
    expect(strict(m).valid).toBe(false);
  });

  it('reports unknown properties with a suggestion', () => {
    const r = strict({ nodes: [{ id: 'a', lable: 'A', capcity: 3 }], edges: [], lyers: [] });
    expect(messages(r)).toEqual([
      'lyers: unknown property "lyers" (did you mean "layers"?)',
      'nodes[0].lable: unknown property "lable" (did you mean "label"?)',
      'nodes[0].capcity: unknown property "capcity" (did you mean "capacity"?)',
    ]);
  });

  it('catches a wrapped or mis-shaped JSON payload', () => {
    const r = strict({ data: undefined, model: { nodes: [{ id: 'a' }] } });
    expect(messages(r)).toEqual(['data: data is undefined', 'model: unknown property "model" (it holds a model: load its "model" property instead)']);
  });

  it('reports undefined values', () => {
    const r = strict({ nodes: [{ id: 'a', label: undefined }], edges: [{ from: 'a', to: 'a', kind: undefined }] });
    expect(messages(r)).toEqual(['nodes[0].label: label is undefined', 'edges[0].kind: kind is undefined']);
  });

  it('reports unknown node, group and edge kinds', () => {
    const r = strict({
      nodes: [{ id: 'a', kind: 'servce' }, { id: 'b', kind: 'databse' }],
      groups: [{ id: 'g', kind: 'cluster' }],
      edges: [{ from: 'a', to: 'b', kind: 'pubish' }],
    });
    expect(messages(r)).toEqual([
      'nodes[0].kind: unknown node kind "servce" (did you mean "service"?)',
      'nodes[1].kind: unknown node kind "databse" (did you mean "database"?)',
      'groups[0].kind: unknown group kind "cluster" (expected "group" or "box")',
      'edges[0].kind: unknown edge kind "pubish" (did you mean "publish"?)',
    ]);
  });

  it('accepts edge kinds declared through a style, and registered kinds', () => {
    const m = { nodes: [{ id: 'a', kind: 'lambda' }], edges: [{ from: 'a', to: 'a', kind: 'audit' }], styles: { 'edge.audit': { color: 'red' } } };
    expect(messages(strict(m))).toEqual(['nodes[0].kind: unknown node kind "lambda"']);
    const registry = createRegistry();
    registry.registerKind({ kind: 'lambda', shape: 'hexagon', schema: { runtime: { type: 'string' } } });
    expect(strict({ ...m, nodes: [{ id: 'a', kind: 'lambda', runtime: 'node22' }] }, { registry }).valid).toBe(true);
  });

  it('accepts the properties a kind declares, only on that kind', () => {
    expect(strict({ nodes: [{ id: 'q', kind: 'queue', deadLetter: 'dlq' }, { id: 'dlq', kind: 'queue' }] }).valid).toBe(true);
    expect(messages(strict({ nodes: [{ id: 's', kind: 'service', deadLetter: 'dlq' }] }))).toEqual(['nodes[0].deadLetter: unknown property "deadLetter"']);
  });

  it('reports layer references even when no layers are declared', () => {
    expect(validateModel({ nodes: [{ id: 'a', layer: 'svc' }] }).valid).toBe(true);
    expect(messages(strict({ nodes: [{ id: 'a', layer: 'svc' }] }))).toEqual(['nodes[0].layer: unknown layer "svc" (no layers are declared)']);
  });

  it('accepts pinned group positions and box sizes, and checks their types', () => {
    const m = { nodes: [{ id: 'a', parent: 'g' }], groups: [{ id: 'g', x: 10, y: 20, pinned: true, width: 120, height: 40, children: ['a'] }] };
    expect(strict(m)).toEqual({ valid: true, errors: [] });
    const bad = { nodes: [], groups: [{ id: 'g', x: '10', y: Number.NaN, pinned: 'yes', width: -1 }] };
    expect(messages(validateModel(bad))).toEqual([
      'groups[0].x: x must be a number',
      'groups[0].y: y must be a number',
      'groups[0].width: width must be a non-negative number',
      'groups[0].pinned: pinned must be a boolean',
    ]);
  });
  it('knows the move edge kind', () => {
    const m = { nodes: [{ id: 'q', kind: 'queue' }, { id: 'q.dlq', kind: 'queue' }], edges: [{ from: 'q.dlq', to: 'q', kind: 'move' }] };
    expect(strict(m)).toEqual({ valid: true, errors: [] });
  });
  it('always accepts description, data, meta and x-/_ extension keys', () => {
    expect(strict({ title: 'demo', nodes: [{ id: 'a', description: 'd', data: { any: 1 }, meta: {}, 'x-owner': 'team', _note: 1 }] }).valid).toBe(true);
  });

  it('passes the repo fixtures and the example scene', () => {
    expect(messages(strict(demoModel()))).toEqual([]);
    expect(messages(strict(loadExampleScene()))).toEqual([]);
  });

  it('keeps the built-in name lists in step with createRegistry()', () => {
    const r = createRegistry();
    expect([...BUILTIN_NODE_KINDS].sort()).toEqual([...r.kinds.keys()].sort());
    expect([...BUILTIN_EDGE_KINDS].sort()).toEqual([...r.edgeKinds.keys()].sort());
    const base = new Set(['items', 'capacity']);
    for (const [kind, def] of r.kinds) {
      const extra = Object.keys(def.schema ?? {}).filter((k) => !base.has(k));
      expect([...(BUILTIN_KIND_PROPERTIES[kind] ?? [])].sort(), kind).toEqual(extra.sort());
    }
    // with and without a registry the same model gives the same issues
    const m = { nodes: [{ id: 't', kind: 'topic', partitions: 3, patitions: 2 }] };
    expect(strictIssues(m)).toEqual(strictIssues(m, { registry: r }));
  });
});

describe('parse(text, { strict: true })', () => {
  const ok = `
layer edge z=0
layer services z=1
client web @edge
service api "Orders API" @services
queue orders capacity=500 dead-letter=dlq @services
queue dlq @services
group checkout "Checkout" dir=right padding=16 @services {
  api -> orders : publish
}
web -> api : call "HTTP"
style publish color=#f59e0b dashed
layout engine=layered dir=down nodeGap=40
`;

  it('accepts a clean program', () => {
    expect(() => parse(ok, { strict: true })).not.toThrow();
  });
  it('parses pinned groups and round-trips them', async () => {
    const { stringify } = await import('systemviz/dsl');
    const text = 'layout engine=manual\ngroup pool "Pool" x=400 y=0 engine=grid columns=1 {\n  service w1\n  service w2\n}\n';
    const model = parse(text, { strict: true });
    expect(model.groups[0]).toMatchObject({ id: 'pool', x: 400, y: 0, layout: { engine: 'grid', columns: 1 } });
    const again = parse(stringify(model), { strict: true });
    expect(again.groups[0]).toMatchObject({ id: 'pool', x: 400, y: 0, layout: { engine: 'grid', columns: 1 } });
  });

  it('rejects undeclared edge endpoints instead of auto-declaring them', () => {
    expect(() => parse('service api\napi -> dbb', { strict: true })).toThrow(/Undeclared element "dbb"/);
    expect(parse('service api\napi -> dbb').nodes.map((n) => n.id)).toEqual(['api', 'dbb']);
  });

  it('points at the statement with an unknown kind', () => {
    let err;
    try {
      parse('service api\nservce worker\napi -> worker', { strict: true });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DslError);
    expect(err.line).toBe(2);
    expect(err.reason).toBe('node "worker": unknown node kind "servce" (did you mean "service"?)');
  });

  it('rejects misspelled attributes and edge kinds', () => {
    expect(() => parse('queue q capacty=5', { strict: true })).toThrow(/node "q": unknown property "capacty" \(did you mean "capacity"\?\) \(line 1/);
    expect(() => parse('service a\nservice b\na -> b : pubish', { strict: true })).toThrow(/edge "a -> b": unknown edge kind "pubish" \(did you mean "publish"\?\) \(line 3/);
  });

  it('rejects undeclared layers, with or without layer statements', () => {
    expect(() => parse('service a @svc', { strict: true })).toThrow(/unknown layer "svc" \(no layers are declared\)/);
    expect(() => parse('layer services\nservice a @servics', { strict: true })).toThrow(/unknown layer "servics" \(did you mean "services"\?\) \(line 2/);
  });

  it('uses the registry for custom kinds and keywords', () => {
    const registry = createRegistry();
    registry.registerKind({ kind: 'lambda', shape: 'hexagon', schema: { runtime: { type: 'string' } } });
    expect(() => parse('lambda fn runtime=node22', { strict: true, registry })).not.toThrow();
    expect(() => parse('lambda fn', { strict: true })).toThrow(/unknown node kind "lambda"/);
  });

  it('validate() reports every strict issue of a JSON text', () => {
    const r = validate('{"nodes":[{"id":"a","knd":"service"}],"edges":[{"from":"a","to":"b"}]}', { strict: true });
    expect(r.valid).toBe(false);
    expect(r.errors.map((e) => e.path)).toEqual(['edges[0].to', 'nodes[0].knd']);
  });
});

describe('viz.load(input, { strict: true })', () => {
  it('rejects a JSON model with typos and loads nothing', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    const err = await viz.load({ nodes: [{ id: 'a', knd: 'service' }] }, { strict: true }).catch((e) => e);
    expect(err).toBeInstanceOf(ModelError);
    expect(err.message).toMatch(/nodes\[0\]\.knd: unknown property "knd" \(did you mean "kind"\?\)/);
    expect(err.issues).toHaveLength(1);
    expect(viz.graph.nodes.size).toBe(0);
    viz.dispose();
  });

  it('rejects JSON text and DSL text with typos', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await expect(viz.load('{"nodes":[{"id":"a","kind":"servce"}]}', { strict: true })).rejects.toThrow(/did you mean "service"/);
    await expect(viz.load('service a\na -> b', { strict: true })).rejects.toThrow(DslError);
    viz.dispose();
  });

  it('loads a clean model', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(demoModel(), { strict: true });
    expect(viz.graph.nodes.size).toBeGreaterThan(0);
    viz.dispose();
  });

  it('uses the viz registry', async () => {
    const registry = createRegistry();
    registry.registerKind({ kind: 'lambda', shape: 'hexagon' });
    const viz = createSystemViz(null, { clock: 'manual', registry });
    await viz.load({ nodes: [{ id: 'fn', kind: 'lambda' }] }, { strict: true });
    await viz.load('lambda fn2', { strict: true });
    expect(viz.graph.nodes.has('fn2')).toBe(true);
    viz.dispose();
  });
});
