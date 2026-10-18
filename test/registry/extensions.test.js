import { describe, it, expect } from 'vitest';
import { createRegistry, Registry, createSystemViz, lightTheme, builtinKinds } from 'systemviz';
import { parse } from 'systemviz/dsl';
import { demoModel, clock } from '../helpers/fixtures.js';

describe('registry extension points', () => {
  it('rejects collisions unless override is set, for every kind of registration', () => {
    const r = createRegistry();
    const dup = [
      () => r.registerKind({ kind: 'service' }),
      () => r.registerKind({ kind: 'mine', aliases: ['queue'] }),
      () => r.registerEdgeKind({ kind: 'call' }),
      () => r.registerLayout({ id: 'layered', layout() {} }),
      () => r.registerRouter({ id: 'orthogonal', route() {} }),
      () => r.registerTheme(lightTheme),
      () => r.registerSource('sse', () => () => {}),
    ];
    for (const f of dup) expect(f).toThrow(/already registered/);
    r.registerPostProcessor({ id: 'pp', process() {} });
    expect(() => r.registerPostProcessor({ id: 'pp', process() {} })).toThrow();
    r.registerDslKeyword('kw', () => {});
    expect(() => r.registerDslKeyword('kw', () => {})).toThrow();
    r.registerPlugin({ id: 'p', install() {} });
    expect(() => r.registerPlugin({ id: 'p', install() {} })).toThrow();
    r.registerKind({ kind: 'service', shape: 'sphere' }, { override: true });
    expect(r.getKind('service').shape).toBe('sphere');
    expect(() => r.registerKind({})).toThrow(/needs a "kind"/);
    expect(() => r.registerLayout({ id: 'x' })).toThrow(/layout\(\)/);
    expect(() => r.registerRouter({ id: 'x' })).toThrow(/route\(\)/);
    expect(() => r.registerPostProcessor({ id: 'x' })).toThrow(/process\(\)/);
    expect(() => r.registerPlugin({ id: 'x' })).toThrow(/install\(\)/);
    expect(() => r.registerTheme({})).toThrow(/needs an "id"/);
    expect(() => r.registerEdgeKind({})).toThrow(/needs a "kind"/);
  });
  it('falls back to generic kinds and lists registered engines in errors', () => {
    const r = createRegistry();
    expect(r.getKind('unknown').kind).toBe('generic');
    expect(r.getEdgeKind('unknown').kind).toBe('generic');
    expect(() => r.getLayout('nope')).toThrow(/Registered: layered, tree, grid, manual, force/);
    expect(() => r.getRouter('nope')).toThrow(/Registered: orthogonal, straight, polyline/);
    r.unregisterPostProcessor('missing');
    const empty = createRegistry({ defaults: false });
    expect(empty.kinds.size + empty.layouts.size + empty.themes.size).toBe(0);
    expect(empty.getKind('x')).toMatchObject({ kind: 'x', shape: 'box' });
    const seeded = createRegistry({ engines: [{ id: 'e', layout() {} }], routers: [{ id: 'r', route() {} }], primitives: [{ kind: 'p' }], sources: { s: () => () => {} } });
    expect(seeded.layouts.has('e') && seeded.routers.has('r') && seeded.kinds.get('p').primitive && seeded.sources.has('s')).toBe(true);
    expect(builtinKinds.length).toBeGreaterThan(5);
    expect(new Registry().kinds.size).toBe(0);
  });
  it('clone is independent', () => {
    const r = createRegistry();
    const c = r.clone();
    c.registerKind({ kind: 'only-in-clone' });
    expect(r.kinds.has('only-in-clone')).toBe(false);
  });
  it('custom theme, edge kind with ops, DSL keyword and kind work end to end', async () => {
    const registry = createRegistry();
    registry.registerTheme({ ...lightTheme, id: 'corp', kinds: { ...lightTheme.kinds, lambda: '#ff00ff' } });
    registry.registerKind({ kind: 'lambda', shape: 'hexagon', width: 70, height: 30 });
    registry.registerEdgeKind({ kind: 'invoke', arrow: true, op: 'push', opAt: 'arrive', opTarget: 'to', particleSize: 9 });
    registry.registerDslKeyword('lambda', ({ args, attrs, model, scope }) => model.nodes.push({ id: args[0], kind: 'lambda', parent: scope.group, ...attrs }));
    const model = parse('lambda fn runtime=node\nstack s\nfn -> s : invoke', { registry });
    const viz = createSystemViz(null, { clock: 'manual', registry, theme: 'corp' });
    const c = clock(viz);
    await viz.load(model);
    const fn = viz.scene.nodeById.get('fn');
    expect(fn).toMatchObject({ kind: 'lambda', width: 70, style: { shape: 'hexagon', color: '#ff00ff' } });
    expect(viz.scene.edges[0].style.particleSize).toBe(9);
    viz.traffic.emit({ from: 'fn', to: 's', kind: 'invoke', payload: 'frame' });
    c.advance(900);
    expect(viz.graph.getNode('s').items).toEqual(['frame']);
  });
  it('custom router, source type and plugins:false', async () => {
    const registry = createRegistry();
    registry.registerRouter({ id: 'diag', route: (req) => [{ x: req.from.x, y: req.from.y }, { x: req.to.x, y: req.to.y }] });
    registry.registerSource('burst', (sink, spec) => { for (let i = 0; i < spec.n; i++) sink.emit({ from: 'web', to: 'api' }); return () => {}; });
    let installed = 0;
    registry.registerPlugin({ id: 'counter', install: () => { installed++; } });
    const viz = createSystemViz(null, { clock: 'manual', registry, plugins: false, layout: { routing: 'diag' } });
    await viz.load(demoModel());
    expect(installed).toBe(0);
    expect(viz.scene.edgeById.get('api->orders').points.length).toBe(2); // same layer: the custom router's two points are used as is
    expect(viz.scene.edgeById.get('web->api').points.length).toBe(4); // cross-layer edges get a riser inserted
    viz.connect({ type: 'burst', n: 3 });
    viz.tick(16);
    expect(viz.traffic.particles.length).toBe(3);
  });
});
