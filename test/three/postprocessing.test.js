// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createSystemViz } from 'systemviz';
import { threeRenderer } from 'systemviz/three';
import { demoModel, clock } from '../helpers/fixtures.js';
import { fakeRenderer } from '../helpers/fakes.js';

// the lazily loaded passes and environment need a GPU: stand-ins record what the renderer does with them
const made = { chains: [], envs: [] };
vi.mock('../../packages/systemviz/src/three/postprocessing.ts', () => ({
  createBloomComposer: vi.fn(async (renderer, scene, camera, bloom) => {
    const chain = {
      composer: { render: vi.fn(), setSize: vi.fn(), setPixelRatio: vi.fn(), dispose: vi.fn() },
      renderPass: { camera, dispose: vi.fn() },
      bloomPass: { ...bloom, dispose: vi.fn() },
      outputPass: { dispose: vi.fn() },
    };
    made.chains.push(chain);
    return chain;
  }),
  disposeBloomChain: vi.fn((chain) => {
    chain.disposed = true;
    chain.composer.dispose();
  }),
}));
vi.mock('../../packages/systemviz/src/three/environment.ts', () => ({
  presetEnvironment: vi.fn(async () => {
    const target = { texture: { isTexture: true }, dispose: vi.fn() };
    made.envs.push(target);
    return target;
  }),
}));

async function setup(advanced) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const gl = { ...fakeRenderer(), render: vi.fn(), isWebGLRenderer: true, getPixelRatio: () => 1, shadowMap: { enabled: false, type: null }, toneMapping: 0, toneMappingExposure: 1 };
  const viz = createSystemViz(el, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => gl, labels: 'none', camera: 'perspective' }) });
  await viz.load({ ...demoModel(), advanced });
  await viz.renderer.effectsReady;
  return { viz, r: viz.renderer, gl, c: clock(viz) };
}

beforeEach(() => {
  made.chains = [];
  made.envs = [];
});

describe('bloom', () => {
  it('renders through the composer, follows the camera and the canvas size', async () => {
    const { r, gl, c } = await setup({ bloom: { enabled: true, strength: 1.5 } });
    const [chain] = made.chains;
    expect(r.bloom).toBe(chain);
    expect(chain.bloomPass.strength).toBe(1.5);
    expect(r.particleMaterial.color.r).toBe(5); // particles brighter than white, so they bloom
    c.advance(32);
    expect(chain.composer.render).toHaveBeenCalledTimes(2);
    expect(gl.render).not.toHaveBeenCalled();
    r.setCamera('orthographic');
    c.advance(16);
    expect(chain.renderPass.camera).toBe(r.ortho);
    r.ctx.container = { clientWidth: 640, clientHeight: 360 };
    r.resize();
    expect(chain.composer.setSize).toHaveBeenLastCalledWith(640, 360);
  });

  it('updates the running chain, and disposes it when bloom goes away', async () => {
    const { viz, r, gl, c } = await setup({ bloom: { enabled: true } });
    await viz.load({ ...demoModel(), advanced: { bloom: { enabled: true, threshold: 0.5, particleIntensity: 3 } } });
    expect(made.chains.length).toBe(1);
    expect(r.bloom.bloomPass.threshold).toBe(0.5);
    expect(r.particleMaterial.color.r).toBe(3);
    await viz.load(demoModel());
    expect(made.chains[0].disposed).toBe(true);
    expect(r.bloom).toBe(null);
    expect(r.particleMaterial.color.r).toBe(1);
    c.advance(16);
    expect(gl.render).toHaveBeenCalledTimes(1);
  });

  it('drops a chain that finishes loading after bloom was turned off', async () => {
    const el = document.createElement('div');
    const gl = { ...fakeRenderer(), isWebGLRenderer: true, getPixelRatio: () => 1, shadowMap: { enabled: false, type: null } };
    const viz = createSystemViz(el, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => gl, labels: 'none' }) });
    const loading = viz.load({ ...demoModel(), advanced: { bloom: { enabled: true } } });
    await loading;
    const pending = viz.renderer.effectsReady;
    await viz.load(demoModel()); // turned off before the passes arrive
    await pending;
    expect(viz.renderer.bloom).toBe(null);
    expect(made.chains.every((ch) => ch.disposed)).toBe(true);
  });

  it('is released with the renderer', async () => {
    const { viz } = await setup({ bloom: { enabled: true } });
    viz.dispose();
    expect(made.chains[0].disposed).toBe(true);
  });
});

describe('environment', () => {
  it('lights the scene from the preset, keeps it on intensity changes, and disposes it', async () => {
    const { viz, r } = await setup({ environment: { enabled: true, intensity: 0.4 } });
    expect(r.three.environment).toBe(made.envs[0].texture);
    expect(r.three.environmentIntensity).toBe(0.4);
    await viz.load({ ...demoModel(), advanced: { environment: { enabled: true, intensity: 0.8 } } });
    await r.effectsReady;
    expect(made.envs.length).toBe(1);
    expect(r.three.environmentIntensity).toBe(0.8);
    await viz.load(demoModel());
    expect(made.envs[0].dispose).toHaveBeenCalled();
    expect(r.three.environment).toBe(null);
  });
});
