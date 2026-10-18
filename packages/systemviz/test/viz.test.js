import { describe, it, expect } from 'vitest';
import { createSystemViz, iterableSource, functionSource, createSource, parseMessage, timerSource, renderToString, lightTheme, describeScene } from '../src/index.js';

const model = {
  layers: [{ id: 'a' }, { id: 'b' }],
  nodes: [{ id: 'x', layer: 'a' }, { id: 'y', kind: 'database', layer: 'b', label: 'Store' }, { id: 'q', kind: 'queue', layer: 'a', items: ['m'] }],
  edges: [{ from: 'x', to: 'y', kind: 'write' }, { from: 'x', to: 'q', kind: 'publish', label: 'pub' }],
  groups: [{ id: 'g', label: 'Group', children: ['x', 'q'] }],
};

describe('SystemViz', () => {
  it('loads, relayouts on change and exposes the scene', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    const layouts = [];
    viz.on('layout', (s) => layouts.push(s.nodes.length));
    await viz.load(model);
    expect(viz.scene.nodes.length).toBe(3);
    viz.update({ type: 'node.add', node: { id: 'z', layer: 'b' } });
    await viz.ready();
    expect(viz.scene.nodeById.has('z')).toBe(true);
    viz.update((g) => {
      g.addNode({ id: 'w' });
      g.addEdge({ from: 'w', to: 'z' });
    });
    await viz.ready();
    expect(viz.scene.edgeById.has('w->z')).toBe(true);
    expect(layouts.length).toBe(3);
    viz.dispose();
  });
  it('expands and collapses groups', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(model);
    viz.collapse('g');
    await viz.ready();
    expect(viz.scene.nodeById.get('g').isGroup).toBe(true);
    viz.toggle('g');
    await viz.ready();
    expect(viz.scene.groups.length).toBe(1);
  });
  it('connects sources and disconnects on dispose', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(model);
    const stop = viz.connect(iterableSource([{ from: 'x', to: 'y' }, [{ from: 'x', to: 'q', kind: 'publish' }]]));
    await new Promise((r) => setTimeout(r, 10));
    viz.tick(16);
    expect(viz.traffic.particles.length).toBe(2);
    stop();
    let stopped = false;
    viz.connect(functionSource(() => () => { stopped = true; }));
    viz.dispose();
    expect(stopped).toBe(true);
  });
  it('resolves source specs', () => {
    expect(createSource('wss://x').id).toBe('ws:wss://x');
    expect(createSource('https://x/events').id).toBe('sse:https://x/events');
    expect(createSource(() => {}).id).toBe('function');
    expect(createSource({ type: 'timer', produce: () => null }).id).toBe('timer');
    expect(() => createSource({ type: 'nope' })).toThrow();
    expect(parseMessage('{"events":[{"from":"a","to":"b"}]}')).toEqual([{ from: 'a', to: 'b' }]);
    expect(parseMessage('not json')).toEqual([]);
  });
  it('timer sources tick', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(model);
    const stop = viz.connect(timerSource(() => ({ from: 'x', to: 'y' }), 5));
    await new Promise((r) => setTimeout(r, 30));
    stop();
    viz.tick(16);
    expect(viz.traffic.particles.length).toBeGreaterThan(1);
    viz.dispose();
  });
  it('renders SVG headlessly', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(model);
    const svg = viz.toSVG();
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('data-id="x"');
    expect(svg).toContain('Store');
    expect(svg).toContain('class="sv-group"');
    expect(svg).toContain('marker-end');
    expect(svg).toContain('<desc>');
    const flat = renderToString(viz.scene, { theme: lightTheme, layerMode: 'flat', labels: false });
    expect(flat).not.toContain('<text');
    expect(describeScene(viz.scene)).toContain('x write y');
    viz.dispose();
  });
  it('supports themes and custom registries', async () => {
    const viz = createSystemViz(null, { clock: 'manual', theme: 'dark' });
    await viz.load(model);
    expect(viz.theme.id).toBe('dark');
    await viz.setTheme({ kinds: { service: '#123456' } });
    expect(viz.scene.nodeById.get('x').style.color).toBe('#123456');
    viz.registry.registerKind({ kind: 'lambda', shape: 'hexagon', width: 80, height: 30, color: '#abcdef' });
    viz.update({ type: 'node.add', node: { id: 'fn', kind: 'lambda' } });
    await viz.ready();
    expect(viz.scene.nodeById.get('fn')).toMatchObject({ width: 80, style: { shape: 'hexagon', color: '#abcdef' } });
    viz.dispose();
  });
  it('rejects DSL strings with a helpful error', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await expect(viz.load('service a')).rejects.toThrow(/systemviz\/dsl/);
  });
  it('installs plugins', async () => {
    const { createRegistry } = await import('../src/index.js');
    const registry = createRegistry();
    const calls = [];
    registry.registerPlugin({ id: 'p', install: (viz) => { calls.push('install'); viz.on('select', (id) => calls.push(id)); return () => calls.push('dispose'); } });
    const viz = createSystemViz(null, { clock: 'manual', registry });
    viz.select('x');
    viz.dispose();
    expect(calls).toEqual(['install', 'x', 'dispose']);
  });
});
