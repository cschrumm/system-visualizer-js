import { describe, it, expect } from 'vitest';
import { normalizeModel, ModelError } from 'systemviz';

describe('normalizeModel (public API)', () => {
  it('returns a model despite reference errors when strict is false', () => {
    const m = normalizeModel({ edges: [{ from: 'a', to: 'b' }] }, { strict: false });
    expect(m.edges[0].id).toBe('a->b');
    expect(m.nodes).toEqual([]);
  });
  it('applies defaultKind and keeps explicit kinds', () => {
    const m = normalizeModel({ nodes: [{ id: 'a' }, { id: 'b', kind: 'queue' }] }, { defaultKind: 'function' });
    expect(m.nodes.map((n) => n.kind)).toEqual(['function', 'queue']);
  });
  it('throws when an element is listed in two groups', () => {
    expect(() => normalizeModel({ nodes: [{ id: 'x' }], groups: [{ id: 'g1', children: ['x'] }, { id: 'g2', children: ['x'] }] })).toThrow(/both/);
  });
  it('throws on group nesting cycles', () => {
    expect(() => normalizeModel({ groups: [{ id: 'a', parent: 'b' }, { id: 'b', parent: 'a' }] })).toThrow(/cycle/);
  });
  it('box groups default to collapsed, explicit collapsed:false wins', () => {
    const m = normalizeModel({ groups: [{ id: 'a', kind: 'box' }, { id: 'b', kind: 'box', collapsed: false }, { id: 'c' }] });
    expect(m.groups.map((g) => g.collapsed)).toEqual([true, false, false]);
  });
  it('infers a group layer by majority of its children and nested groups', () => {
    const m = normalizeModel({
      layers: [{ id: 'l1' }, { id: 'l2' }],
      nodes: [{ id: 'a', layer: 'l2' }, { id: 'b', layer: 'l2' }, { id: 'c', layer: 'l1' }, { id: 'd' }],
      groups: [{ id: 'outer', children: ['inner', 'c'] }, { id: 'inner', children: ['a', 'b', 'd'] }],
    });
    const g = Object.fromEntries(m.groups.map((x) => [x.id, x.layer]));
    expect(g).toEqual({ outer: 'l2', inner: 'l2' });
    expect(m.nodes.find((n) => n.id === 'd').layer).toBe('l2');
    expect(m.nodes.find((n) => n.id === 'c').layer).toBe('l1');
  });
  it('sorts layers by z and uses the lowest as default', () => {
    const m = normalizeModel({ layers: [{ id: 'top', z: 5 }, { id: 'bottom', z: -1 }], nodes: [{ id: 'a' }] });
    expect(m.layers.map((l) => l.id)).toEqual(['bottom', 'top']);
    expect(m.nodes[0].layer).toBe('bottom');
  });
  it('assigns layer z from the index when missing', () => {
    const m = normalizeModel({ layers: [{ id: 'a' }, { id: 'b' }] });
    expect(m.layers.map((l) => l.z)).toEqual([0, 1]);
  });
  it('generates edge ids that avoid element ids', () => {
    const m = normalizeModel({ nodes: [{ id: 'a' }, { id: 'b' }, { id: 'a->b' }], edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'b' }] });
    expect(m.edges.map((e) => e.id)).toEqual(['a->b#2', 'a->b#3']);
  });
  it('expands port shorthand strings', () => {
    const m = normalizeModel({ nodes: [{ id: 'g', ports: ['in', 'out/right', 'adm/left/0.75', { id: 'o', side: 'top' }] }] });
    expect(m.nodes[0].ports).toEqual([{ id: 'in' }, { id: 'out', side: 'right' }, { id: 'adm', side: 'left', position: 0.75 }, { id: 'o', side: 'top' }]);
  });
  it('fills children from parent and parent from children', () => {
    const m = normalizeModel({ nodes: [{ id: 'a', parent: 'g' }, { id: 'b' }], groups: [{ id: 'g', children: ['b'] }] });
    expect(m.groups[0].children.sort()).toEqual(['a', 'b']);
    expect(m.nodes.map((n) => n.parent)).toEqual(['g', 'g']);
  });
  it('exposes issues on ModelError', () => {
    try {
      normalizeModel({ nodes: [{ id: 'a' }, { id: 'a' }] });
      throw new Error('no throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ModelError);
      expect(e.issues[0].path).toBe('nodes[1].id');
    }
  });
});
