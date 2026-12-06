// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { Fog, FogExp2, GridHelper, Mesh, MeshStandardMaterial, ShadowMaterial, NoToneMapping, ACESFilmicToneMapping, AgXToneMapping } from 'three';
import { createSystemViz } from 'systemviz';
import { threeRenderer } from 'systemviz/three';
import { demoModel } from '../helpers/fixtures.js';
import { fakeRenderer } from '../helpers/fakes.js';

/** A WebGL-like fake: tone mapping and shadow fields, but not `isWebGLRenderer`, so nothing lazy loads. */
async function setup(advanced, options = {}) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const gl = { ...fakeRenderer(), shadowMap: { enabled: false, type: null }, toneMapping: NoToneMapping, toneMappingExposure: 1 };
  const viz = createSystemViz(el, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => gl, labels: 'none', ...options }) });
  await viz.load({ ...demoModel(), advanced });
  return { viz, r: viz.renderer, gl };
}
const objects = (r, type) => r.disposables.filter((o) => o.userData?.type === type);

describe('renderer effects', () => {
  it('sets tone mapping and exposure, and resets them without the section', async () => {
    const { viz, gl } = await setup({ toneMapping: { enabled: true, type: 'aces', exposure: 1.3 } });
    expect(gl.toneMapping).toBe(ACESFilmicToneMapping);
    expect(gl.toneMappingExposure).toBe(1.3);
    await viz.load({ ...demoModel(), advanced: { toneMapping: { enabled: true, type: 'agx' } } });
    expect(gl.toneMapping).toBe(AgXToneMapping);
    await viz.load(demoModel());
    expect(gl.toneMapping).toBe(NoToneMapping);
    expect(gl.toneMappingExposure).toBe(1);
  });

  it('adds fog only under the perspective camera, spanning the far side of the view', async () => {
    const { viz, r } = await setup({ fog: { enabled: true } }, { camera: 'orthographic' });
    expect(r.three.fog).toBe(null);
    r.setCamera('perspective');
    const fog = r.three.fog;
    expect(fog).toBeInstanceOf(Fog);
    expect(fog.color.getHexString()).toBe(r.three.background.getHexString());
    expect(fog.near).toBeGreaterThan(0);
    expect(fog.far).toBeGreaterThan(fog.near);
    r.setCamera('orthographic');
    expect(r.three.fog).toBe(null);
    await viz.load({ ...demoModel(), advanced: { fog: { enabled: true, density: 0.001, color: '#ff0000' } } });
    r.setCamera('perspective');
    expect(r.three.fog).toBeInstanceOf(FogExp2);
    expect(r.three.fog.color.getHexString()).toBe('ff0000');
  });

  it('follows the theme for fog and ground colors', async () => {
    const { viz, r } = await setup({ fog: { enabled: true }, ground: { enabled: true } }, { camera: 'perspective' });
    const before = r.three.fog.color.getHexString();
    await viz.setTheme('dark');
    expect(r.three.fog.color.getHexString()).not.toBe(before);
    expect(r.three.fog.color.getHexString()).toBe(r.three.background.getHexString());
    expect(objects(r, 'ground')[0].material.color.getHexString()).toBe(viz.theme.layer.fill.replace('#', '').toLowerCase());
  });

  it('lays a lit ground under the lowest layer with a grid, receiving the shadows', async () => {
    const { viz, r } = await setup({ ground: { enabled: true }, shadow: { enabled: true, receivers: 'ground' } });
    const [ground] = objects(r, 'ground');
    expect(ground).toBeInstanceOf(Mesh);
    expect(ground.material).toBeInstanceOf(MeshStandardMaterial);
    expect(ground.receiveShadow).toBe(true);
    const lowest = Math.min(...r.scene.layers.map((l) => l.z));
    expect(ground.position.y).toBeLessThan(r._pos(0, 0, lowest).y);
    const b = r.scene.bounds;
    expect(ground.geometry.parameters.width).toBeGreaterThan(Math.max(b.maxX - b.minX, b.maxY - b.minY));
    expect(objects(r, 'ground-grid')[0]).toBeInstanceOf(GridHelper);
    // the ground replaces the invisible catcher
    expect(objects(r, 'shadow')).toEqual([]);
    viz.layers.collapse();
    expect(objects(r, 'ground')[0].position.y).toBeLessThan(0);
  });

  it('keeps the catchers of the upper layers with receivers=layers, and drops the grid on request', async () => {
    const { r } = await setup({ ground: { enabled: true, grid: false }, shadow: { enabled: true } });
    expect(objects(r, 'ground-grid')).toEqual([]);
    const catchers = objects(r, 'shadow');
    expect(catchers.every((c) => c.material instanceof ShadowMaterial)).toBe(true);
    expect(catchers.length).toBe(r.scene.layers.length - 1);
  });

  it('keeps particles and labels out of tone mapping', async () => {
    const { r } = await setup({ toneMapping: { enabled: true, type: 'aces' } });
    expect(r.particleMaterial.toneMapped).toBe(false);
  });

  it('skips environment and bloom without a WebGL renderer, with one warning each', async () => {
    const warn = [];
    const original = console.warn;
    console.warn = (m) => warn.push(String(m));
    try {
      const { r } = await setup({ environment: { enabled: true }, bloom: { enabled: true } });
      await r.effectsReady;
      expect(r.bloom).toBe(null);
      expect(r.three.environment).toBe(null);
      expect(warn.filter((w) => /advanced\.(environment|bloom) needs a WebGLRenderer/.test(w)).length).toBe(2);
    } finally {
      console.warn = original;
    }
  });
});
