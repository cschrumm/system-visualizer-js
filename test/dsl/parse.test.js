import { describe, it, expect } from 'vitest';
import { parse, tokenize } from 'systemviz/dsl';
import { createRegistry, normalizeModel } from 'systemviz';

describe('DSL parse (public API)', () => {
  it('treats # followed by a space as a comment and #abc as a color', () => {
    const m = parse('# a comment\nservice a color=#abc\nstyle #a color=#ff0000 # trailing');
    expect(m.nodes[0].color).toBe('#abc');
    expect(m.styles['#a']).toEqual({ color: '#ff0000' });
  });
  it('supports // and /* */ comments while keeping line numbers', () => {
    expect(() => parse('service a // one\n/* two\nthree */\nservice a')).toThrow(/line 4/);
  });
  it('decodes string escapes and second strings as description', () => {
    const m = parse('service a "line\\nbreak \\"q\\"" "desc"');
    expect(m.nodes[0].label).toBe('line\nbreak "q"');
    expect(m.nodes[0].description).toBe('desc');
  });
  it('parses numbers, booleans, null and lists', () => {
    const m = parse('service a x=-1.5 y=10 flag=true off=false nothing=null items=[a, "b c", 3]');
    expect(m.nodes[0]).toMatchObject({ x: -1.5, y: 10, flag: true, off: false, nothing: null, items: ['a', 'b c', 3] });
  });
  it('the node keyword uses the default kind', () => {
    expect(parse('node a').nodes[0].kind).toBe('service');
    expect(parse('node a', { defaultKind: 'generic' }).nodes[0].kind).toBe('generic');
  });
  it('reverses <- edges, marks <-> bidirectional and shares chain attributes', () => {
    const m = parse('service a\nservice b\nservice c\nb <- a : call weight=3\na <-> c : stream "both"\na -> b -> c : read');
    expect(m.edges[0]).toMatchObject({ from: 'a', to: 'b', weight: 3 });
    expect(m.edges[1]).toMatchObject({ from: 'a', to: 'c', kind: 'stream', bidirectional: true, label: 'both' });
    expect(m.edges.slice(2).map((e) => e.kind)).toEqual(['read', 'read']);
  });
  it('resolves ports on dotted ids only when the base id is declared', () => {
    const m = parse('service svc.v2 ports=[out]\nservice b\nsvc.v2.out -> b\nservice x.y\nx.y -> b');
    expect(m.edges[0]).toMatchObject({ from: 'svc.v2', to: 'b', fromPort: 'out' });
    expect(m.edges[1]).toMatchObject({ from: 'x.y', to: 'b' });
    expect(m.edges[1].fromPort).toBeUndefined();
  });
  it('inherits @layer through nested groups and adopts top-level endpoints', () => {
    const m = parse(`
      layer l1
      layer l2
      service outside
      group g @l2 {
        box inner { service deep }
        outside -> deep
      }
    `);
    expect(m.nodes.find((n) => n.id === 'deep')).toMatchObject({ parent: 'inner', layer: 'l2' });
    expect(m.groups.find((g) => g.id === 'inner')).toMatchObject({ parent: 'g', layer: 'l2', collapsed: true });
    expect(m.nodes.find((n) => n.id === 'outside').parent).toBe('g');
  });
  it('maps layout aliases (layout=, dir=) in groups and the layout statement', () => {
    const m = parse('group g layout=dagre dir=left padding=8 { service a }\nlayout layout=tree dir=up');
    expect(m.groups[0].layout).toEqual({ engine: 'dagre', direction: 'LEFT', padding: 8 });
    expect(m.layout).toEqual({ engine: 'tree', direction: 'UP' });
  });
  it('supports style selectors of every form and dashed→dash', () => {
    const m = parse('style publish color=red dashed\nstyle node.service color=blue\nstyle edge.call width=2\nstyle #api color=#123456');
    expect(m.styles).toEqual({ publish: { color: 'red', dash: true }, 'node.service': { color: 'blue' }, 'edge.call': { width: 2 }, '#api': { color: '#123456' } });
  });
  it('runs custom keywords with args, attrs, scope and line', () => {
    const registry = createRegistry();
    const calls = [];
    registry.registerDslKeyword('deploy', (ctx) => calls.push(ctx));
    parse('group g {\n  deploy api eu west replicas=3 "label" @svc\n}', { registry });
    expect(calls[0]).toMatchObject({ args: ['api', 'eu', 'west'], attrs: { replicas: 3, label: 'label', layer: 'svc' }, scope: { group: 'g' }, line: 2 });
  });
  it('produces a model that normalizes', () => {
    const m = parse('layer a\nqueue q capacity=5 items=[x, y] @a\nstack s items=[main]\nq -> s : consume');
    expect(() => normalizeModel(m)).not.toThrow();
  });
  it('tokenizes punctuation, arrows, colors and strings', () => {
    const types = tokenize("a -> b : x color=#abc #1234ab { } 'single' 1.5 -2").map((t) => t.type);
    expect(types).toEqual(['id', 'arrow', 'id', 'punct', 'id', 'id', 'punct', 'color', 'color', 'punct', 'punct', 'string', 'number', 'number', 'eof']);
  });
});
