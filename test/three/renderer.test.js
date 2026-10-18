import { describe, it, expect, vi } from 'vitest';
import { createSystemViz } from 'systemviz';
import { threeRenderer, makeLabelSprite } from 'systemviz/three';
import { InstancedMesh, LineSegments, LineDashedMaterial, Object3D } from 'three';
import { demoModel, clock } from '../helpers/fixtures.js';
import { fakeRenderer } from '../helpers/fakes.js';

async function setup(options = {}, model = demoModel()) {
  const gl = fakeRenderer();
  const viz = createSystemViz(null, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => gl, labels: 'none', ...options }) });
  await viz.load(model);
  return { viz, r: viz.renderer, gl, c: clock(viz) };
}

describe('three renderer (headless)', () => {
  it('creates one instanced mesh per shape, item meshes, pulse rings, arrows and dashed lines', async () => {
    const m = demoModel();
    m.edges.push({ from: 'web', to: 'db', kind: 'call', bidirectional: true });
    const { r } = await setup({}, m);
    expect(r.nodeMeshes.map((x) => x.mesh.userData.shape).sort()).toEqual(['bar', 'box', 'capsule', 'cylinder', 'rounded']);
    const items = r.disposables.filter((o) => o instanceof InstancedMesh && o.userData.type === 'items');
    expect(items.map((i) => i.count)).toEqual([8]); // one ghost mesh: 3 empty slots (orders) + 5 (dlq); the stack is hidden in the box
    const arrows = r.disposables.find((o) => o instanceof InstancedMesh && o.geometry === r.arrowGeometry);
    expect(arrows.count).toBe(r.scene.edges.filter((e) => e.style.arrow).length + 1);
    expect(r.disposables.some((o) => o instanceof LineSegments && o.material instanceof LineDashedMaterial)).toBe(true);
    expect(r.pulseRings.size).toBe(0); // worker is hidden inside the collapsed box
  });
  it('supports custom labels and layerPlanes:false', async () => {
    const labels = vi.fn(() => new Object3D());
    const { r } = await setup({ labels, layerPlanes: false });
    expect(labels).toHaveBeenCalledTimes(r.scene.nodes.length);
    expect(r.labelObjects.size).toBe(r.scene.nodes.length);
    expect(r.disposables.some((o) => o.userData?.type === 'layer')).toBe(false);
  });
  it('layer modes, isolation, fading and camera switching', async () => {
    const { viz, r } = await setup();
    const api = r.scene.nodeById.get('api');
    const zAt = () => r._pos(api.x, api.y, api.z).y;
    const stacked = zAt();
    viz.layers.explode(3);
    expect(zAt()).toBeCloseTo(stacked * 3, 5);
    viz.layers.collapse();
    expect(zAt()).toBe(0);
    viz.layers.stack();
    viz.layers.isolate('data');
    expect(r.layerGroups.get('services').visible).toBe(false);
    viz.layers.fade('data', 0.5);
    viz.layers.reset();
    expect([...r.layerGroups.values()].every((g) => g.visible)).toBe(true);
    r.setCamera('perspective');
    expect(r.camera).toBe(r.persp);
    r.setCamera('orthographic');
    expect(r.camera).toBe(r.ortho);
  });
  it('renders every frame, moves particles, colors selection and transitions', async () => {
    const { viz, r, c } = await setup({ transition: 100 });
    viz.traffic.emit({ from: 'web', to: 'api', duration: 300 });
    c.advance(32);
    expect(r.particles.count).toBe(1);
    viz.select('api');
    c.advance(16);
    expect(r.lastColors.get('api')).toBe(viz.theme.selection);
    viz.select(null);
    c.advance(16);
    expect(r.lastColors.get('api')).toBe(viz.scene.nodeById.get('api').style.color);
    await viz.relayout({ direction: 'RIGHT' });
    expect(r._tween).not.toBeNull();
    c.advance(200);
    expect(r._tween).toBeNull();
    const colorize = vi.fn(() => '#010203');
    viz.hooks.colorizeNode = colorize;
    c.advance(16);
    expect(colorize).toHaveBeenCalled();
  });
  it('autoFit:false skips fitting and dispose releases resources', async () => {
    const { viz, r } = await setup({ autoFit: false, maxParticles: 2 });
    const fit = vi.spyOn(r, 'fit');
    await viz.relayout({ direction: 'UP' });
    expect(fit).not.toHaveBeenCalled();
    viz.traffic.emit(Array.from({ length: 10 }, () => ({ from: 'web', to: 'api' })));
    viz.tick(16);
    expect(r.particles.count).toBeLessThanOrEqual(2);
    const geo = vi.spyOn(r.particleGeometry, 'dispose');
    viz.dispose();
    expect(geo).toHaveBeenCalled();
    expect(r.scene).toBeNull();
  });
  it('label sprites need a document', () => {
    expect(makeLabelSprite('x', { color: '#fff' })).toBeNull();
  });
});
