import { describe, it, expect } from 'vitest';
import { Scene, PerspectiveCamera, WebGLRenderTarget } from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createBloomComposer, disposeBloomChain } from '../../packages/systemviz/src/three/postprocessing.ts';

// Building the real three/addons passes needs no GPU, so CI checks their API on every
// three.js version in the matrix (r170 and the latest).
describe('three/addons used by the effects', () => {
  it('builds, resizes and disposes the bloom chain', async () => {
    const renderer = { getPixelRatio: () => 1, getSize: (v) => v.set(320, 200) };
    const chain = await createBloomComposer(renderer, new Scene(), new PerspectiveCamera(), { strength: 0.7, radius: 0.3, threshold: 1 }, { width: 320, height: 200, samples: 4 });
    expect(chain.composer.passes).toEqual([chain.renderPass, chain.bloomPass, chain.outputPass]);
    expect(chain.composer.renderTarget1).toBeInstanceOf(WebGLRenderTarget);
    expect(chain.composer.renderTarget1.samples).toBe(4);
    expect(chain.bloomPass.strength).toBe(0.7);
    chain.composer.setSize(640, 400);
    disposeBloomChain(chain);
  });
  it('builds the room environment', () => {
    const room = new RoomEnvironment();
    expect(room.children.length).toBeGreaterThan(0);
    room.dispose?.();
  });
});
