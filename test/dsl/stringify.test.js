import { describe, it, expect } from 'vitest';
import { parse, stringify, treePaths } from 'systemviz/dsl';
import { normalizeModel } from 'systemviz';

const sorted = (m) => ({ ...m, nodes: [...m.nodes].sort((a, b) => a.id.localeCompare(b.id)), edges: [...m.edges].sort((a, b) => a.id.localeCompare(b.id)), groups: [...m.groups].sort((a, b) => a.id.localeCompare(b.id)).map((g) => ({ ...g, children: [...g.children].sort() })) });
const roundTrip = (m) => expect(sorted(normalizeModel(parse(stringify(normalizeModel(m)))))).toEqual(sorted(normalizeModel(m)));

describe('DSL stringify', () => {
  it('round-trips ports, bidirectional edges, weights and labels with quotes', () => {
    roundTrip({
      nodes: [{ id: 'gw', kind: 'gateway', ports: ['public/left/0.3', { id: 'admin', side: 'left', position: 0.7 }], label: 'a "quoted" label' }, { id: 'b' }],
      edges: [{ from: 'gw', to: 'b', fromPort: 'public', bidirectional: true, weight: 2, label: 'x y' }],
    });
  });
  it('round-trips nested groups, boxes and the collapsed flag', () => {
    roundTrip({
      layers: [{ id: 'a' }, { id: 'b' }],
      nodes: [{ id: 'x', layer: 'b' }, { id: 'y' }, { id: 'z' }],
      groups: [{ id: 'outer', label: 'Outer', children: ['inner', 'z'], layout: { direction: 'RIGHT', engine: 'grid' } }, { id: 'inner', kind: 'box', children: ['x'] }, { id: 'col', collapsed: true, children: ['y'] }],
    });
  });
  it('round-trips tree paths and stack items', () => {
    roundTrip({ nodes: [{ id: 't', kind: 'tree', items: ['app', 'app/db', 'app/db/pool', 'features'] }, { id: 's', kind: 'stack', items: ['main', 'parse step'] }] });
  });
  it('emits layout and style lines and omits the default call kind', () => {
    const text = stringify({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b', kind: 'call' }, { from: 'b', to: 'a', kind: 'reply' }], layout: { engine: 'layered', direction: 'DOWN' }, styles: { publish: { color: '#f59e0b', dash: true } } });
    expect(text).toContain('a -> b\n');
    expect(text).toContain('b -> a : reply');
    expect(text).toContain('layout engine=layered direction=DOWN');
    expect(text).toContain('style publish color=#f59e0b dash');
  });
  it('flattens nested tree objects to paths and keeps non-simple objects', () => {
    expect(treePaths([{ id: 'app', label: 'app', children: [{ id: 'app/db', label: 'db' }] }, 'x', { id: 'weird', extra: 1 }])).toEqual(['app', 'app/db', 'x', { id: 'weird', extra: 1 }]);
  });
});
