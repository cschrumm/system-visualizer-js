import { describe, it, expect } from 'vitest';
import { renderToString, describeScene, shapePath, makeProjection, computeViewBox, lightTheme, darkTheme, createSystemViz } from 'systemviz';
import { demoModel } from '../helpers/fixtures.js';

async function scene(extra = {}) {
  const viz = createSystemViz(null, { clock: 'manual' });
  const m = demoModel();
  Object.assign(m, extra);
  await viz.load(m);
  return viz.scene;
}

describe('SVG string renderer', () => {
  it('escapes markup in ids, labels, titles and the description', async () => {
    const s = await scene({ nodes: [{ id: 'a<b', label: 'Tom & "Jerry"' }, { id: 'c' }], edges: [{ from: 'a<b', to: 'c', label: '<x>' }], groups: [], layers: [] });
    const svg = renderToString(s, { theme: lightTheme, title: 'T & T' });
    expect(svg).toContain('data-id="a&lt;b"');
    expect(svg).toContain('Tom &amp; &quot;Jerry&quot;');
    expect(svg).toContain('&lt;x&gt;');
    expect(svg).toContain('<title>T &amp; T</title>');
    expect(svg).not.toMatch(/<a<b/);
  });
  it('projects layers in flat, stack and oblique modes', async () => {
    const s = await scene();
    const flat = makeProjection(s, { layerMode: 'flat' });
    const stack = makeProjection(s, { layerMode: 'stack', layerGap: 10 });
    const oblique = makeProjection(s, { layerMode: 'oblique', oblique: { x: 1, y: -1 } });
    expect(flat.project({ x: 1, y: 2, z: 300 })).toEqual({ x: 1, y: 2 });
    expect(oblique.project({ x: 0, y: 0, z: 100 })).toEqual({ x: 100, y: -100 });
    const top = s.layers.find((l) => l.id === 'data');
    const bottom = s.layers.find((l) => l.id === 'edge');
    expect(stack.project(top).y).toBeLessThan(stack.project(bottom).y);
    // riser points between planes are interpolated
    const mid = stack.project({ x: 0, y: 0, z: (top.z + bottom.z) / 2 }).y;
    expect(mid).toBeGreaterThan(stack.project({ x: 0, y: 0, z: top.z }).y);
    expect(mid).toBeLessThan(stack.project({ x: 0, y: 0, z: bottom.z }).y);
    expect(makeProjection(s, {}).mode).toBe('stack');
    const vb = computeViewBox(s, stack.project, 5);
    expect(vb.width).toBeGreaterThan(0);
  });
  it('builds a path per shape', () => {
    const n = (shape) => ({ width: 100, height: 40, style: { shape } });
    expect(shapePath(n('cylinder')).split('M').length).toBe(3);
    expect(shapePath(n('hexagon'))).toMatch(/^M.*z$/);
    expect(shapePath(n('capsule'))).toContain('a20,20');
    expect(shapePath(n('sphere'))).toContain('a50,20');
    expect(shapePath(n('box'))).toBe('M-50,-20 h100 v40 h-100 z');
    expect(shapePath(n('rounded'))).toContain('a8,8');
  });
  it('toggles labels and arrows, marks bidirectional and dashed edges, badges and pulses', async () => {
    const s = await scene({ styles: { 'edge.publish': { dash: true } }, edges: [{ from: 'web', to: 'api', bidirectional: true }, { from: 'api', to: 'orders', kind: 'publish' }], nodes: [...demoModel().nodes.map((n) => (n.id === 'orders' ? { ...n, items: ['a', 'b', 'c', 'd', 'e'], capacity: 2 } : n.id === 'api' ? { ...n, longRunning: true } : n))] });
    const full = renderToString(s, { theme: darkTheme, interactive: true, className: 'x y' });
    expect(full).toContain('marker-start="url(#sv-arrow-start)"');
    expect(full).toContain('stroke-dasharray="6 4"');
    expect(full).toContain('class="sv-pulse"');
    expect(full).toContain('>+3<');
    expect(full).toContain('▸ 2');
    expect(full).toContain('tabindex="0"');
    expect(full).toContain('class="systemviz x y"');
    expect(full).toContain(`background:${darkTheme.background}`);
    const bare = renderToString(s, { theme: lightTheme, labels: false, arrows: false, layerPlanes: false });
    expect(bare).not.toContain('<text');
    expect(bare).not.toContain('marker-end');
    expect(bare).not.toContain('class="sv-layer"');
  });
  it('describes the scene for assistive technology', async () => {
    const d = describeScene(await scene());
    expect(d).toMatch(/^\d+ nodes, \d+ edges, 3 layers\./);
    expect(d).toContain('Layer services:');
    expect(d).toContain('worker write db.');
  });
});
