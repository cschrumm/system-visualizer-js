// SPDX-License-Identifier: Apache-2.0
import { BoxGeometry, CylinderGeometry, SphereGeometry } from 'three';
import type { BufferGeometry } from 'three';

export const SHAPES = ['box', 'rounded', 'cylinder', 'bar', 'sphere', 'plane', 'hexagon', 'capsule', 'frame'] as const;

export function geometryFor(shape: string): BufferGeometry {
  switch (shape) {
    case 'cylinder': return new CylinderGeometry(0.5, 0.5, 1, 24);
    case 'sphere': return new SphereGeometry(0.5, 16, 12);
    case 'hexagon': return new CylinderGeometry(0.5, 0.5, 1, 6);
    case 'capsule': return new CylinderGeometry(0.5, 0.5, 1, 20);
    case 'plane': return new BoxGeometry(1, 0.1, 1);
    default: return new BoxGeometry(1, 1, 1);
  }
}
