// SPDX-License-Identifier: Apache-2.0
import { Color, Fog, FogExp2, GridHelper, Mesh, MeshStandardMaterial, PlaneGeometry } from 'three';
import { TONE_MAPPING_VALUES } from '../model/advanced.js';
import { boundsInfo } from '../layout/scene.js';
import { presetEnvironment } from './environment.js';
import { createBloomComposer, disposeBloomChain } from './postprocessing.js';
import type { LineBasicMaterial } from 'three';
import type { PositionedScene } from '../layout/scene.js';
import type { ThreeRendererInstance as R } from './index.js';

/**
 * Renderer effects from `model.advanced`: tone mapping, fog, the lit ground,
 * and the lazily loaded environment light and bloom (WebGL only).
 */

const warned = new Set<string>();
function warnOnce(key: string, message: string): void {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(message);
}

/**
 * Apply the effect settings that do not depend on the scene, and start or
 * stop the environment and bloom loads. Runs whenever `model.advanced` changes.
 */
export function applyEffects(r: R) {
  const { toneMapping, fog } = r.advanced;
  const gl = r.renderer;
  if (gl && 'toneMapping' in gl) {
    gl.toneMapping = toneMapping.enabled ? TONE_MAPPING_VALUES[toneMapping.type as keyof typeof TONE_MAPPING_VALUES] ?? 0 : 0;
    gl.toneMappingExposure = toneMapping.enabled ? toneMapping.exposure : 1;
  }
  if (fog.enabled) {
    const color = new Color(fog.color ?? r.theme.background);
    r.fog = fog.density != null ? new FogExp2(color, fog.density) : new Fog(color, fog.near ?? 1, fog.far ?? 1000);
  } else r.fog = null;
  syncFog(r);
  placeEffects(r);
  syncEnvironment(r);
  syncBloom(r);
  r.effectsReady = Promise.all([r._envLoad, r._bloomLoad]).then(() => {});
}

/** Fog only in the perspective view: the top view looks at everything from the same distance. */
export function syncFog(r: R) {
  r.three.fog = r.fog && r.camera === r.persp ? r.fog : null;
}

/** Scene-dependent effect settings: the scene radius that automatic fog distances are measured in. */
export function placeEffects(r: R) {
  if (!r.scene) return;
  const b = boundsInfo(r.scene.bounds);
  r._fogRadius = Math.max(b.width, b.height, 1) / 2;
  updateFog(r, true);
}

/**
 * Linear fog without `near`/`far` follows the camera: clear up to the point it looks
 * at, and full 1.25 scene radii behind it, so the far side of the scene and the edge
 * of the ground fade out from any distance. Runs every frame (cheap) and after layouts.
 */
export function updateFog(r: R, force = false) {
  const fog = r.fog as Fog | null;
  if (!fog || !fog.isFog || (r.camera !== r.persp && !force)) return;
  const spec = r.advanced.fog;
  if (spec.near != null && spec.far != null) {
    fog.near = spec.near;
    fog.far = spec.far;
    return;
  }
  const target = r.controls?.target ?? r._camTarget;
  const distance = r.persp.position.distanceTo(target);
  const radius = r._fogRadius || 500;
  fog.near = spec.near ?? distance;
  fog.far = spec.far ?? Math.max(fog.near + 1, distance + 1.25 * radius);
}

/** A round grid cell near `size`: 1, 2 or 5 × 10^k. */
function niceCell(size: number): number {
  const p = 10 ** Math.floor(Math.log10(Math.max(size, 1e-6)));
  const m = size / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

/**
 * The lit ground: a square plane under the lowest layer, larger than the
 * scene by `margin` (by default far enough for fog to hide its edges), that
 * receives shadows, plus an optional grid on it.
 * Built with the scene (it is a disposable).
 * @returns whether a ground was built
 */
export function buildGround(r: R, scene: PositionedScene): boolean {
  const g = r.advanced.ground;
  if (!g.enabled) return false;
  const b = boundsInfo(scene.bounds);
  const extent = Math.max(b.width, b.height);
  // wide enough that its edges lie past the fog, whichever way the camera looks
  const margin = g.margin ?? Math.max(400, extent * 1.5);
  const cell = g.gridCell ?? niceCell(extent / 24);
  const side = Math.ceil((extent + margin * 2) / cell) * cell;
  // the lowest layer, not bounds.minZ, which reaches half a node depth below it
  const lowest = scene.layers.length ? Math.min(...scene.layers.map((l) => l.z)) : scene.bounds.minZ;
  const material = new MeshStandardMaterial({
    color: new Color(g.color ?? r.theme.layer.fill),
    roughness: g.roughness,
    metalness: g.metalness,
    opacity: g.opacity,
    transparent: g.opacity < 1,
    // a matte floor reflects little of the environment; at grazing angles it would turn gray
    envMapIntensity: 0.2,
  });
  const ground = new Mesh(new PlaneGeometry(side, side), material);
  ground.rotation.x = -Math.PI / 2;
  ground.position.copy(r._pos(b.cx, b.cy, lowest));
  ground.position.y -= 1 + g.offset;
  ground.receiveShadow = r.shadows && r.advanced.shadow.receivers !== 'none';
  ground.userData = { type: 'ground' };
  r.root.add(ground);
  r.disposables.push(ground);
  if (g.grid) {
    const color = new Color(g.gridColor ?? r.theme.layer.stroke);
    const grid = new GridHelper(side, Math.round(side / cell), color, color);
    const m = grid.material as LineBasicMaterial;
    m.transparent = true;
    m.opacity = g.gridOpacity;
    m.depthWrite = false;
    grid.position.copy(ground.position);
    grid.position.y += 0.5;
    grid.userData = { type: 'ground-grid' };
    r.root.add(grid);
    r.disposables.push(grid);
  }
  return true;
}

// ------------------------------------------------------- environment light

/** Load, keep or drop the environment map for `advanced.environment`. */
export function syncEnvironment(r: R) {
  const env = r.advanced.environment;
  const gl = r.renderer;
  if (!env.enabled || !gl) return dropEnvironment(r);
  if (!gl.isWebGLRenderer) {
    warnOnce('environment', 'systemviz: advanced.environment needs a WebGLRenderer; it is skipped');
    return dropEnvironment(r);
  }
  // r163+: environment intensity is a scene setting, so changing it needs no new map
  if ('environmentIntensity' in r.three) (r.three as any).environmentIntensity = env.intensity;
  if (r._envPreset === env.preset && (r._envTarget || r._envLoad)) return;
  dropEnvironment(r);
  r._envPreset = env.preset;
  const load = presetEnvironment(gl, env.preset)
    .then((target) => {
      if (r._envLoad !== load) return target.dispose();
      r._envLoad = null;
      r._envTarget = target;
      r.three.environment = target.texture;
    })
    .catch((e) => {
      if (r._envLoad === load) r._envLoad = null;
      warnOnce('environment-load', `systemviz: could not load the "${env.preset}" environment (${e?.message ?? e}); with an import map, map "three/addons/" too`);
    });
  r._envLoad = load;
}

export function dropEnvironment(r: R) {
  r._envLoad = null;
  r._envPreset = null;
  r._envTarget?.dispose();
  r._envTarget = null;
  r.three.environment = null;
}

// ------------------------------------------------------------------ bloom

/** Load, update or drop the bloom post-processing chain for `advanced.bloom`. */
export function syncBloom(r: R) {
  const bloom = r.advanced.bloom;
  const gl = r.renderer;
  if (!bloom.enabled || !gl) return dropBloom(r);
  if (!gl.isWebGLRenderer) {
    warnOnce('bloom', 'systemviz: advanced.bloom needs a WebGLRenderer; it is skipped');
    return dropBloom(r);
  }
  if (r.bloom) return updateBloom(r);
  if (r._bloomLoad) return;
  const size = { width: r.width, height: r.height, samples: r.options.antialias === false ? 0 : 4 };
  const load = createBloomComposer(gl, r.three, r.camera, bloom, size)
    .then((chain) => {
      if (r._bloomLoad !== load || !r.advanced.bloom.enabled) return disposeBloomChain(chain);
      r._bloomLoad = null;
      chain.composer.setPixelRatio?.(gl.getPixelRatio?.() ?? 1);
      chain.composer.setSize(r.width, r.height);
      r.bloom = chain;
      updateBloom(r);
    })
    .catch((e) => {
      if (r._bloomLoad === load) r._bloomLoad = null;
      warnOnce('bloom-load', `systemviz: could not load the bloom passes (${e?.message ?? e}); with an import map, map "three/addons/" too`);
    });
  r._bloomLoad = load;
}

/** Copy the settings into the running chain; particles get brighter than white so they bloom. */
function updateBloom(r: R) {
  const b = r.advanced.bloom;
  const pass = r.bloom!.bloomPass;
  pass.strength = b.strength;
  pass.radius = b.radius;
  pass.threshold = b.threshold;
  r.particleMaterial.color.setScalar(b.particleIntensity);
}

export function dropBloom(r: R) {
  r._bloomLoad = null;
  if (r.bloom) disposeBloomChain(r.bloom);
  r.bloom = null;
  r.particleMaterial.color.setScalar(1);
}

/** Release everything the effects hold (renderer disposal). */
export function disposeEffects(r: R) {
  dropBloom(r);
  dropEnvironment(r);
  r.fog = null;
  r.three.fog = null;
}
