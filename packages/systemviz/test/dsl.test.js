import { describe, it, expect } from 'vitest';
import { parse, stringify, tokenize, DslError } from '../src/dsl/index.js';
import { normalizeModel, createRegistry } from '../src/index.js';

const source = `
# comment line
layer edge z=0
layer services z=1 "Services"
layer data z=2

client web "Web client" @edge
service api "Orders API" @services
queue orders capacity=500 @services
service worker long-running @services
database db @data

group checkout "Checkout" layout=layered dir=right routing=orthogonal padding=16 @services {
  api -> orders : publish
  orders -> worker : consume
}
web -> api : call "HTTP" // trailing comment
worker -> db : write
api <-> worker : stream
db <- worker : read
style publish color=#f59e0b dashed
style #api color=#ff0000
style node.service color=blue
layout engine=layered dir=down nodeGap=40
`;

describe('DSL parse', () => {
  it('compiles the reference example', () => {
    const m = parse(source);
    expect(m.layers.map((l) => l.id)).toEqual(['edge', 'services', 'data']);
    expect(m.layers[1]).toMatchObject({ z: 1, label: 'Services' });
    expect(m.nodes.find((n) => n.id === 'worker')).toMatchObject({ kind: 'service', longRunning: true, layer: 'services' });
    expect(m.nodes.find((n) => n.id === 'orders')).toMatchObject({ kind: 'queue', capacity: 500 });
    const g = m.groups[0];
    expect(g).toMatchObject({ id: 'checkout', label: 'Checkout', layer: 'services', layout: { engine: 'layered', direction: 'RIGHT', routing: 'orthogonal', padding: 16 } });
    expect(m.nodes.filter((n) => n.parent === 'checkout').map((n) => n.id).sort()).toEqual(['api', 'orders', 'worker']);
    expect(m.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'api', to: 'orders', kind: 'publish' }),
      expect.objectContaining({ from: 'web', to: 'api', kind: 'call', label: 'HTTP' }),
      expect.objectContaining({ from: 'api', to: 'worker', kind: 'stream', bidirectional: true }),
      expect.objectContaining({ from: 'worker', to: 'db', kind: 'read' }),
    ]));
    expect(m.styles).toEqual({ publish: { color: '#f59e0b', dash: true }, '#api': { color: '#ff0000' }, 'node.service': { color: 'blue' } });
    expect(m.layout).toEqual({ engine: 'layered', direction: 'DOWN', nodeGap: 40 });
    expect(() => normalizeModel(m)).not.toThrow();
  });
  it('supports chains, lists, ports and nested groups', () => {
    const m = parse(`
      service a ports=[in, out]
      stack s items=[main, "parse step", eval]
      group outer {
        box inner { service b; service c }
        a.out -> b -> c : call weight=2
      }
    `);
    expect(m.nodes.find((n) => n.id === 's').items).toEqual(['main', 'parse step', 'eval']);
    expect(m.groups.map((g) => [g.id, g.kind, g.parent ?? null, g.collapsed])).toEqual([['outer', 'group', null, undefined], ['inner', 'box', 'outer', true]]);
    expect(m.edges.map((e) => `${e.from}>${e.to}`)).toEqual(['a>b', 'b>c']);
    expect(m.edges[0]).toMatchObject({ fromPort: 'out', weight: 2 });
    expect(m.nodes.find((n) => n.id === 'b').parent).toBe('inner');
  });
  it('auto-declares edge endpoints unless strict', () => {
    const m = parse('x -> y : call');
    expect(m.nodes.map((n) => n.id)).toEqual(['x', 'y']);
    expect(() => parse('x -> y', { strict: true })).toThrow(DslError);
  });
  it('reports errors with positions', () => {
    try {
      parse('service a\n  -> b');
      throw new Error('should fail');
    } catch (e) {
      expect(e).toBeInstanceOf(DslError);
      expect(e.line).toBe(2);
    }
    expect(() => parse('service a "unterminated')).toThrow(/Unterminated/);
    expect(() => parse('service a\nservice a')).toThrow(/Duplicate/);
  });
  it('supports registered keywords', () => {
    const registry = createRegistry();
    registry.registerDslKeyword('lambda', ({ args, attrs, model, scope }) => {
      model.nodes.push({ id: args[0], kind: 'function', runtime: attrs.runtime, parent: scope.group });
    });
    const m = parse('group g { lambda fn runtime=node22 }', { registry });
    expect(m.nodes[0]).toEqual({ id: 'fn', kind: 'function', runtime: 'node22', parent: 'g' });
  });
  it('tokenizes colors, arrows and punctuation', () => {
    const t = tokenize('a -> b : x color=#abc #1234ab { }').map((x) => x.type);
    expect(t).toEqual(['id', 'arrow', 'id', 'punct', 'id', 'id', 'punct', 'color', 'color', 'punct', 'punct', 'eof']);
  });
});

describe('DSL stringify', () => {
  it('round-trips a model', () => {
    const m1 = parse(source);
    const text = stringify(m1);
    const m2 = parse(text);
    const sorted = (m) => ({ ...m, nodes: [...m.nodes].sort((a, b) => a.id.localeCompare(b.id)), edges: [...m.edges].sort((a, b) => a.id.localeCompare(b.id)) });
    expect(sorted(normalizeModel(m2))).toEqual(sorted(normalizeModel(m1)));
  });
});
