import { describe, it, expect } from 'vitest';
import { SystemGraph, itemChangeIds } from 'systemviz';
import { demoModel } from '../helpers/fixtures.js';

const graph = () => SystemGraph.fromJSON(demoModel());

describe('SystemGraph (public API)', () => {
  it('flags structural changes only for layout-relevant patches', () => {
    const g = graph();
    const seen = [];
    g.on('change', (c) => seen.push(c.structural));
    g.updateNode('api', { label: 'new label' });
    g.updateNode('api', { items: ['x'] });
    g.updateNode('api', { width: 200 });
    g.updateNode('api', { kind: 'function' });
    expect(seen).toEqual([false, false, true, true]);
    expect(g.revision).toBe(5); // 1 for the initial replace + 4 updates
  });
  it('removeNode drops incident edges and detaches from its group', () => {
    const g = graph();
    g.removeNode('orders');
    expect([...g.edges.values()].some((e) => e.from === 'orders' || e.to === 'orders')).toBe(false);
    expect(g.getGroup('intake').children).toEqual(['api', 'dlq']);
    expect(g.removeNode('orders')).toBe(false);
  });
  it('removeGroup with dissolve:false removes descendants', () => {
    const g = graph();
    g.removeGroup('fulfillment', { dissolve: false });
    expect(g.nodes.has('worker')).toBe(false);
    expect(g.nodes.has('frames')).toBe(false);
    expect(g.edges.has('worker->db')).toBe(false);
  });
  it('updateGroup children re-parents in and out', () => {
    const g = graph();
    g.updateGroup('intake', { children: ['api', 'web'] });
    expect(g.getNode('web').parent).toBe('intake');
    expect(g.getNode('orders').parent).toBe(null);
    expect(g.getGroup('intake').children.sort()).toEqual(['api', 'web']);
  });
  it('removeLayer moves elements to the lowest remaining layer', () => {
    const g = graph();
    g.removeLayer('edge');
    expect(g.getNode('web').layer).toBe('services');
    g.removeLayer('services');
    g.removeLayer('data');
    expect(g.sortedLayers().map((l) => l.id)).toEqual(['default']);
  });
  it('setParent keeps explicit layers and updateNode can move a node to a layer', () => {
    const g = graph();
    g.addGroup({ id: 'dataGroup', layer: 'data' });
    g.setParent('fulfillment', 'dataGroup');
    expect(g.ancestorsOf('worker')).toEqual(['fulfillment', 'dataGroup']);
    expect(g.getGroup('fulfillment').layer).toBe('services');
    expect(g.addNode({ id: 'n', parent: 'dataGroup' }).layer).toBe('data');
    g.updateNode('worker', { layer: 'data' });
    expect(g.layerOf('worker').id).toBe('data');
    g.updateNode('worker', { layer: 'nope' });
    expect(g.layerOf('worker').id).toBe('services'); // unknown layers fall back to the group's layer
  });
  it('apply handles every structural event type and returns false for unknown ones', () => {
    const g = graph();
    const events = [
      { type: 'layer.add', layer: { id: 'infra' } },
      { type: 'node.add', node: { id: 'cache', kind: 'cache', layer: 'infra' } },
      { type: 'node.update', id: 'cache', patch: { label: 'Redis' } },
      { type: 'edge.add', edge: { from: 'api', to: 'cache', kind: 'read' } },
      { type: 'edge.update', id: 'api->cache', patch: { label: 'hot' } },
      { type: 'group.add', group: { id: 'g2', children: ['cache'] } },
      { type: 'group.update', id: 'g2', patch: { label: 'G2' } },
      { type: 'group.collapse', id: 'g2' },
      { type: 'group.toggle', id: 'g2' },
      { type: 'group.expand', id: 'intake' },
      { type: 'edge.remove', id: 'api->cache' },
      { type: 'group.remove', id: 'g2' },
      { type: 'node.remove', id: 'cache' },
      { type: 'layer.remove', id: 'infra' },
    ];
    for (const ev of events) expect(g.apply(ev)).toBe(true);
    expect(g.apply({ type: 'nope' })).toBe(false);
    expect(g.apply({ type: 'primitive.op', id: 'frames', op: 'push' })).toBe(false);
    expect(g.nodes.size).toBe(9);
    expect(g.layers.has('infra')).toBe(false);
    g.apply({ type: 'model.replace', model: { nodes: [{ id: 'only' }] } });
    expect([...g.nodes.keys()]).toEqual(['only']);
  });
  it('toJSON is a deep copy and clone is independent', () => {
    const g = graph();
    const json = g.toJSON();
    json.nodes[0].kind = 'changed';
    json.groups[0].children.push('zzz');
    expect(g.getNode(json.nodes[0].id).kind).not.toBe('changed');
    expect(g.getGroup('fulfillment').children).not.toContain('zzz');
    const c = g.clone();
    c.removeNode('db');
    expect(g.nodes.has('db')).toBe(true);
  });
  it('queries: childrenOf, layerOf, edgesOf, collapsedAncestor', () => {
    const g = graph();
    expect(g.childrenOf(null).nodes.map((n) => n.id)).toEqual(['web', 'events', 'mailer', 'db']);
    expect(g.childrenOf('intake').nodes.map((n) => n.id)).toEqual(['api', 'orders', 'dlq']);
    expect(g.layerOf('worker').id).toBe('services');
    expect(g.edgesOf('worker').map((e) => e.id).sort()).toEqual(['frames->worker', 'orders->worker', 'worker->db', 'worker->events', 'worker->frames', 'worker->worker']);
    expect(g.collapsedAncestor('frames')).toBe('fulfillment');
    expect(g.collapsedAncestor('api')).toBe(null);
    expect(g.descendantsOf('intake')).toEqual(new Set(['api', 'orders', 'dlq']));
  });
  it('addEdge validates endpoints and ids', () => {
    const g = graph();
    expect(() => g.addEdge({ from: 'api', to: 'nope' })).toThrow(/Unknown element/);
    const e = g.addEdge({ from: 'api', to: 'db' });
    expect(e.id).toBe('api->db');
    expect(() => g.addEdge({ id: 'api->db', from: 'api', to: 'db' })).toThrow(/already exists/);
    expect(g.addEdge({ from: 'api', to: 'db' }).id).toBe('api->db#2');
  });
  it('batch emits a single change with the combined structural flag', () => {
    const g = graph();
    const seen = [];
    g.on('change', (c) => seen.push(c));
    g.batch(() => {
      g.updateNode('api', { label: 'x' });
      g.batch(() => g.addNode({ id: 'n' }));
    });
    expect(seen).toEqual([{ type: 'batch', structural: true }]);
  });
  it('says what a change patched, and which nodes a batch of item updates touched', () => {
    const g = graph();
    const seen = [];
    g.on('change', (c) => seen.push(c));
    g.updateNode('api', { label: 'x' });
    g.updateNode('orders', { items: ['a'] });
    g.batch(() => g.updateNode('orders', { items: ['a', 'b'] }));
    g.batch(() => {
      g.updateNode('orders', { items: ['a'] });
      g.updateNode('dlq', { items: ['z'] });
      g.updateNode('orders', { items: [] });
    });
    g.batch(() => {
      g.updateNode('orders', { items: ['a'] });
      g.updateNode('api', { label: 'y' });
    });
    expect(seen).toEqual([
      { type: 'node.update', id: 'api', structural: false, keys: ['label'] },
      { type: 'node.update', id: 'orders', structural: false, keys: ['items'] },
      { type: 'node.update', id: 'orders', structural: false, keys: ['items'] },
      { type: 'batch', structural: false, items: ['orders', 'dlq'] },
      { type: 'batch', structural: false },
    ]);
    expect(seen.map(itemChangeIds)).toEqual([null, ['orders'], ['orders'], ['orders', 'dlq'], null]);
    expect(itemChangeIds({ type: 'node.update', id: 'orders', structural: true, keys: ['items'] })).toBe(null);
  });
});
