// SPDX-License-Identifier: Apache-2.0
import { HalfFloatType, Vector2, WebGLRenderTarget } from 'three';
import type { Camera, Scene } from 'three';

/** What {@link createBloomComposer} builds; the renderer renders through `composer`. */
export interface BloomChain {
  composer: any;
  renderPass: any;
  bloomPass: any;
  outputPass: any;
}

/**
 * Post-processing for `advanced.bloom` (WebGL only): render the scene into a
 * half-float target (multisampled, so antialiasing survives), bloom the
 * pixels above the threshold, then tone map and convert to sRGB in the
 * output pass. The passes are loaded from `three/addons` on first use.
 */
export async function createBloomComposer(
  renderer: any,
  scene: Scene,
  camera: Camera,
  bloom: { strength: number; radius: number; threshold: number },
  size: { width: number; height: number; samples: number },
): Promise<BloomChain> {
  const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([
    import('three/addons/postprocessing/EffectComposer.js'),
    import('three/addons/postprocessing/RenderPass.js'),
    import('three/addons/postprocessing/UnrealBloomPass.js'),
    import('three/addons/postprocessing/OutputPass.js'),
  ]);
  const target = new WebGLRenderTarget(size.width, size.height, { type: HalfFloatType, samples: size.samples });
  const composer = new EffectComposer(renderer, target);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(new Vector2(size.width, size.height), bloom.strength, bloom.radius, bloom.threshold);
  const outputPass = new OutputPass();
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(outputPass);
  composer.setSize(size.width, size.height);
  return { composer, renderPass, bloomPass, outputPass };
}

/** Free the render targets and pass materials of a chain. */
export function disposeBloomChain(chain: BloomChain): void {
  chain.renderPass.dispose?.();
  chain.bloomPass.dispose?.();
  chain.outputPass.dispose?.();
  chain.composer.dispose?.();
}
