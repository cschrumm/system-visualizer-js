// SPDX-License-Identifier: Apache-2.0
import { PMREMGenerator } from 'three';
import type { WebGLRenderTarget } from 'three';

/**
 * Prefiltered environment map for `advanced.environment` (image-based light
 * and reflections). `room` is three.js' RoomEnvironment, loaded from
 * `three/addons` on first use. The caller owns, and disposes, the result.
 */
export async function presetEnvironment(renderer: any, preset: string): Promise<WebGLRenderTarget> {
  if (preset !== 'room') throw new Error(`unknown environment preset "${preset}"`);
  const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');
  const pmrem = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  try {
    return pmrem.fromScene(room, 0.04);
  } finally {
    pmrem.dispose();
    (room as { dispose?: () => void }).dispose?.();
  }
}
