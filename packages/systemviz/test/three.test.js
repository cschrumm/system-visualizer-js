import { describe, it, expect } from 'vitest';
import { createSystemViz } from '../src/index.js';
import { threeRenderer, ThreeRendererInstance } from '../src/three/index.js';
import { InstancedMesh } from 'three';

const model = {
  layers: [{ id: 'l1' }, { id: 'l2' }],
  nodes: [
    { id: 'a', layer: 'l1', longRunning: true },
    { id: 'b', kind: 'database', layer: 'l2' },
    { id: 'q', kind: 'queue', layer: 'l1', capacity: 3, items: ['x'] },
  ],
  edges: [{ from: 'a', to: 'b', kind: 'write' }, { from: 'a', to: 'q', kind: 'publish' }, { from: 'q', to: 'a', kind: 'reply' }],
  groups: [{ id: 'g', label: 'G', children: ['a', 'q'] }],
};

function fakeRenderer() {
  return { calls: 0, render() { this.calls++; }, setSize() {}, setPixelRatio() {}, dispose() {}, domElement: null };
}

describe('three renderer (headless scene graph)', () => {
  it('builds instanced meshes, particles and layer groups without WebGL', async () => {
    const viz = createSystemViz(null, { clock: 'manual', renderer: threeRenderer({ createRenderer: fakeRenderer, labels: 'none' }) });
    await viz.load(model);
    const r = /** @type {ThreeRendererInstance} */ (viz.renderer);
    expect(r).toBeInstanceOf(ThreeRendererInstance);
    const shapes = r.nodeMeshes.map((m) => m.mesh.userData.shape).sort();
    expect(shapes).toEqual(['bar', 'cylinder', 'rounded']);
    expect(r.nodeIndex.size).toBe(3);
    expect(r.layerGroups.size).toBe(2);
    expect(r.pulseRings.size).toBe(1);
    const items = r.disposables.filter((o) => o instanceof InstancedMesh && o.userData.type === 'items');
    expect(items.length).toBe(2);
    viz.traffic.emit({ from: 'a', to: 'b', kind: 'write' });
    viz.tick(16);
    viz.tick(32);
    expect(r.particles.count).toBe(1);
    viz.traffic.emit({ from: 'a', to: 'b', kind: 'write', status: 'error' });
    for (let t = 48; t < 1200; t += 16) viz.tick(t);
    expect(r.lastColors.has('b')).toBe(true);
    // layer operations
    viz.layers.explode(3);
    expect(r.layerMode).toBe('exploded');
    viz.layers.isolate('l1');
    expect(r.layerGroups.get('l2').visible).toBe(false);
    viz.layers.reset();
    expect(r.layerGroups.get('l2').visible).toBe(true);
    viz.select('a');
    viz.tick(1300);
    expect(r.lastColors.get('a')).toBe(viz.theme.selection);
    r.setCamera('perspective');
    expect(r.camera).toBe(r.persp);
    viz.dispose();
    expect(r.scene).toBeNull();
  });
  it('animates transitions between layouts', async () => {
    const viz = createSystemViz(null, { clock: 'manual', renderer: threeRenderer({ createRenderer: fakeRenderer, labels: 'none', transition: 200 }) });
    await viz.load(model);
    viz.tick(16);
    await viz.relayout({ direction: 'RIGHT' });
    const r = /** @type {ThreeRendererInstance} */ (viz.renderer);
    expect(r._tween).not.toBeNull();
    viz.tick(32);
    viz.tick(300);
    expect(r._tween).toBeNull();
    viz.dispose();
  });
});
