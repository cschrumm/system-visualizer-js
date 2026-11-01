import { describe, it, expect } from 'vitest';
import { createSystemViz, createRegistry } from 'systemviz';

const json = JSON.stringify({
  layers: [{ id: 'svc', z: 0 }],
  nodes: [{ id: 'api', kind: 'service', layer: 'svc' }, { id: 'db', kind: 'database', layer: 'svc' }],
  edges: [{ from: 'api', to: 'db' }],
});
const dsl = 'layer svc z=0\nservice api @svc\ndatabase db @svc\napi -> db : call\n';

describe('viz.load() with text', () => {
  it('loads a JSON string', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    const scene = await viz.load(json);
    expect(scene.nodes.map((n) => n.id).sort()).toEqual(['api', 'db']);
    expect(viz.graph.edges.size).toBe(1);
    viz.dispose();
  });

  it('loads JSON with leading whitespace and a byte-order mark', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(`\uFEFF\n  ${json}`);
    expect(viz.graph.nodes.has('api')).toBe(true);
    viz.dispose();
  });

  it('loads DSL text', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    const scene = await viz.load(dsl);
    expect(scene.nodes.map((n) => n.id).sort()).toEqual(['api', 'db']);
    expect(viz.graph.nodes.get('db').kind).toBe('database');
    viz.dispose();
  });

  it('JSON text and DSL text give the same graph', async () => {
    const a = createSystemViz(null, { clock: 'manual' });
    const b = createSystemViz(null, { clock: 'manual' });
    await a.load(json);
    await b.load(dsl);
    expect([...a.graph.nodes.keys()].sort()).toEqual([...b.graph.nodes.keys()].sort());
    expect([...a.graph.edges.values()].map((e) => `${e.from}->${e.to}`)).toEqual([...b.graph.edges.values()].map((e) => `${e.from}->${e.to}`));
    a.dispose();
    b.dispose();
  });

  it('honours an explicit format', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await expect(viz.load(dsl, { format: 'json' })).rejects.toThrow(/invalid JSON model/);
    await expect(viz.load(json, { format: 'dsl' })).rejects.toThrow();
    await viz.load(json, { format: 'json' });
    expect(viz.graph.nodes.size).toBe(2);
    await expect(viz.load(dsl, { format: 'yaml' })).rejects.toThrow(/unknown format/);
    await expect(viz.load({ nodes: [] }, { format: 'dsl' })).rejects.toThrow(/needs a string/);
    viz.dispose();
  });

  it('reports malformed JSON with a clear error', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await expect(viz.load('{ "nodes": [ }')).rejects.toThrow(/invalid JSON model/);
    viz.dispose();
  });

  it('rejects non-model values', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await expect(viz.load(42)).rejects.toThrow(/model object or JSON\/DSL text/);
    await expect(viz.load(null)).rejects.toThrow(/got null/);
    viz.dispose();
  });

  it('parses DSL with the viz registry, so custom keywords work', async () => {
    const registry = createRegistry();
    registry.registerDslKeyword('lambda', ({ args, model }) => {
      model.nodes.push({ id: args[0], kind: 'function', label: `λ ${args[0]}` });
    });
    const viz = createSystemViz(null, { clock: 'manual', registry });
    await viz.load('lambda fn\n');
    expect(viz.graph.nodes.get('fn')).toMatchObject({ kind: 'function', label: 'λ fn' });
    viz.dispose();
  });
});
