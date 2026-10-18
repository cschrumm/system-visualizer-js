import { describe, it, expect } from 'vitest';
import { normalizeModel, validateModel, SystemGraph, ModelError } from '../src/index.js';

const demo = {
  layers: [{ id: 'edge', z: 0 }, { id: 'services', z: 1 }, { id: 'data', z: 2 }],
  nodes: [
    { id: 'api', kind: 'service', layer: 'services', label: 'Orders API' },
    { id: 'orders', kind: 'queue', layer: 'services', capacity: 500 },
    { id: 'worker', kind: 'service', layer: 'services', longRunning: true },
    { id: 'db', kind: 'database', layer: 'data' },
  ],
  edges: [
    { id: 'e1', from: 'api', to: 'orders', kind: 'publish' },
    { id: 'e2', from: 'orders', to: 'worker', kind: 'consume' },
    { id: 'e3', from: 'worker', to: 'db', kind: 'call' },
  ],
  groups: [{ id: 'checkout', children: ['api', 'orders', 'worker'], layout: { engine: 'layered', direction: 'RIGHT', routing: 'orthogonal', padding: 16 } }],
  styles: { 'edge.publish': { color: '#f59e0b', dash: true } },
};

describe('validateModel', () => {
  it('accepts the canonical example', () => {
    expect(validateModel(demo)).toEqual({ valid: true, errors: [] });
  });
  it('reports unknown references and duplicates', () => {
    const r = validateModel({ nodes: [{ id: 'a' }, { id: 'a' }], edges: [{ from: 'a', to: 'zzz' }], groups: [{ id: 'g', children: ['nope'] }] });
    expect(r.valid).toBe(false);
    expect(r.errors.map((e) => e.path)).toEqual(expect.arrayContaining(['nodes[1].id', 'edges[0].to', 'groups[0].children[0]']));
  });
  it('rejects bad layout options', () => {
    const r = validateModel({ layout: { direction: 'sideways', nodeGap: -1 } });
    expect(r.errors.length).toBe(2);
  });
});

describe('normalizeModel', () => {
  it('fills defaults and resolves membership both ways', () => {
    const m = normalizeModel(demo);
    expect(m.version).toBe(1);
    const api = m.nodes.find((n) => n.id === 'api');
    expect(api.parent).toBe('checkout');
    expect(m.groups[0].children).toEqual(['api', 'orders', 'worker']);
    expect(m.groups[0].layer).toBe('services');
    expect(m.edges.every((e) => e.id)).toBe(true);
  });
  it('generates stable edge ids', () => {
    const m = normalizeModel({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'b' }] });
    expect(m.edges.map((e) => e.id)).toEqual(['a->b', 'a->b#2']);
  });
  it('inherits the layer from the enclosing group', () => {
    const m = normalizeModel({ layers: [{ id: 'l1' }, { id: 'l2' }], groups: [{ id: 'g', layer: 'l2', children: ['x'] }], nodes: [{ id: 'x' }] });
    expect(m.nodes[0].layer).toBe('l2');
  });
  it('adds a default layer', () => {
    const m = normalizeModel({ nodes: [{ id: 'x' }] });
    expect(m.layers).toEqual([{ id: 'default', z: 0 }]);
    expect(m.nodes[0].layer).toBe('default');
  });
  it('throws ModelError in strict mode', () => {
    expect(() => normalizeModel({ edges: [{ from: 'a', to: 'b' }] })).toThrow(ModelError);
  });
  it('keeps unknown properties', () => {
    const m = normalizeModel({ nodes: [{ id: 'x', custom: { any: 1 } }], extra: true });
    expect(m.nodes[0].custom).toEqual({ any: 1 });
    expect(m.extra).toBe(true);
  });
});

describe('SystemGraph', () => {
  it('round-trips through JSON', () => {
    const g = SystemGraph.fromJSON(demo);
    const json = g.toJSON();
    expect(json.nodes.length).toBe(4);
    expect(SystemGraph.fromJSON(json).toJSON()).toEqual(json);
  });
  it('applies structural events and emits change', () => {
    const g = SystemGraph.fromJSON(demo);
    const changes = [];
    g.on('change', (c) => changes.push(c.type));
    g.apply({ type: 'node.add', node: { id: 'cache', kind: 'cache', layer: 'data' } });
    g.apply({ type: 'edge.add', edge: { from: 'api', to: 'cache', kind: 'read' } });
    g.apply({ type: 'node.remove', id: 'cache' });
    expect(changes).toEqual(['node.add', 'edge.add', 'node.remove']);
    expect(g.edges.has('api->cache')).toBe(false);
  });
  it('collapses groups and resolves visible ids', () => {
    const g = SystemGraph.fromJSON(demo);
    expect(g.visibleId('api')).toBe('api');
    g.collapse('checkout');
    expect(g.visibleId('api')).toBe('checkout');
    expect(g.collapsedAncestor('db')).toBe(null);
    g.expand('checkout');
    expect(g.visibleId('api')).toBe('api');
  });
  it('batches changes', () => {
    const g = SystemGraph.fromJSON(demo);
    let n = 0;
    g.on('change', () => n++);
    g.batch(() => {
      g.addNode({ id: 'x' });
      g.addNode({ id: 'y' });
      g.addEdge({ from: 'x', to: 'y' });
    });
    expect(n).toBe(1);
  });
  it('moves elements between groups and prevents cycles', () => {
    const g = SystemGraph.fromJSON(demo);
    g.addGroup({ id: 'outer' });
    g.setParent('checkout', 'outer');
    expect(g.ancestorsOf('api')).toEqual(['checkout', 'outer']);
    expect(() => g.setParent('outer', 'checkout')).toThrow();
    g.removeGroup('checkout');
    expect(g.getNode('api').parent).toBe('outer');
  });
  it('finds edges including bidirectional ones', () => {
    const g = SystemGraph.fromJSON({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b', bidirectional: true, kind: 'call' }] });
    expect(g.findEdge('b', 'a')?.id).toBe('a->b');
    expect(g.findEdge('a', 'b', 'publish')?.id).toBe('a->b');
  });
});
