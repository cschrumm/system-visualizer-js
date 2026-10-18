import { describe, it, expect } from 'vitest';
import { validateModel, schema } from 'systemviz';

const paths = (r) => r.errors.map((e) => e.path);

describe('validateModel (public API)', () => {
  it('rejects a version other than 1', () => {
    expect(paths(validateModel({ version: 2 }))).toEqual(['version']);
  });
  it('exports a draft 2020-12 schema with the same port shorthand pattern', () => {
    expect(schema.$schema).toContain('2020-12');
    expect(schema.properties.nodes.items.properties.ports.items.oneOf.length).toBe(2);
  });
  it('validates port objects and shorthand strings', () => {
    const ok = validateModel({ nodes: [{ id: 'a', ports: ['in', 'out/right', 'x/top/0.25', { id: 'o', side: 'bottom', position: 1 }] }] });
    expect(ok.valid).toBe(true);
    const bad = validateModel({ nodes: [{ id: 'a', ports: ['bad/diagonal', { side: 'left' }, { id: 'p', side: 'up' }, { id: 'q', position: 2 }] }] });
    expect(paths(bad)).toEqual(['nodes[0].ports[0]', 'nodes[0].ports[1].id', 'nodes[0].ports[2].side', 'nodes[0].ports[3].position']);
  });
  it('checks capacity, items, sizes and ports types', () => {
    const r = validateModel({ nodes: [{ id: 'a', capacity: -1 }, { id: 'b', capacity: 1.5 }, { id: 'c', items: 'x' }, { id: 'd', width: -5 }, { id: 'e', ports: 'p' }] });
    expect(paths(r)).toEqual(['nodes[0].capacity', 'nodes[1].capacity', 'nodes[2].items', 'nodes[3].width', 'nodes[4].ports']);
  });
  it('allows any layer name when no layers are declared', () => {
    expect(validateModel({ nodes: [{ id: 'a', layer: 'anything' }] }).valid).toBe(true);
    expect(paths(validateModel({ layers: [{ id: 'l' }], nodes: [{ id: 'a', layer: 'other' }], groups: [{ id: 'g', layer: 'nope' }] }))).toEqual(['nodes[0].layer', 'groups[0].layer']);
  });
  it('rejects edge ids colliding with element ids and duplicate edge ids', () => {
    const r = validateModel({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ id: 'a', from: 'a', to: 'b' }, { id: 'e', from: 'a', to: 'b' }, { id: 'e', from: 'b', to: 'a' }] });
    expect(paths(r)).toEqual(['edges[0].id', 'edges[2].id']);
  });
  it('rejects self-parenting and self-containing groups', () => {
    const r = validateModel({ groups: [{ id: 'g', parent: 'g', children: ['g'] }] });
    expect(paths(r)).toEqual(expect.arrayContaining(['groups[0].parent', 'groups[0].children[0]']));
  });
  it('reports non-object elements and unknown parents', () => {
    const r = validateModel({ nodes: [null, { id: 'a', parent: 'nope' }], edges: ['x'], layers: [{ z: 'high' }] });
    expect(paths(r)).toEqual(expect.arrayContaining(['nodes[0]', 'nodes[1].parent', 'edges[0]', 'layers[0].id', 'layers[0].z']));
  });
  it('validates nested group layout options', () => {
    const r = validateModel({ groups: [{ id: 'g', layout: { strategy: 'magic', routing: 'curvy', scale: 0, padding: -1 } }], layout: 'x' });
    expect(paths(r)).toEqual(['groups[0].layout.routing', 'groups[0].layout.strategy', 'groups[0].layout.padding', 'groups[0].layout.scale', 'layout']);
  });
  it('rejects a non-object model and non-array collections', () => {
    expect(validateModel(null).valid).toBe(false);
    expect(paths(validateModel({ nodes: {}, styles: [] }))).toEqual(['nodes', 'styles']);
  });
});
