// SPDX-License-Identifier: Apache-2.0
import { ENUM_VALUES, resolveAdvanced } from '../model/advanced.js';
import { boundsInfo } from '../layout/scene.js';
import {
  AmbientLight,
  DirectionalLight,
  PointLight,
  SpotLight,
  HemisphereLight,
  RectAreaLight,
  LightProbe,
  Vector3,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  MeshStandardMaterial,
  MeshPhysicalMaterial,
  MeshToonMaterial,
  MeshNormalMaterial,
  MeshMatcapMaterial,
  MeshDepthMaterial,
  MeshDistanceMaterial,
  ShadowMaterial,
  Color,
  BasicShadowMap,
  PCFShadowMap,
  VSMShadowMap,
} from 'three';

/** @typedef {import('three').Light} Light */
/** @typedef {import('three').Material} Material */

const DEG = Math.PI / 180;

/**
 * three.js light for a resolved light spec (see `resolveAdvanced`). Positions
 * are applied later by the renderer, which knows the scene and the anchors.
 * @param {Record<string, any>} spec
 * @returns {Light}
 */
export function createLight(spec) {
  const color = new Color(spec.color);
  /** @type {any} */
  let light;
  switch (spec.type) {
    case 'AmbientLight': light = new AmbientLight(color, spec.intensity); break;
    case 'HemisphereLight': light = new HemisphereLight(color, new Color(spec.groundColor), spec.intensity); break;
    case 'PointLight': light = new PointLight(color, spec.intensity, spec.distance, spec.decay); break;
    case 'SpotLight': light = new SpotLight(color, spec.intensity, spec.distance, spec.angle * DEG, spec.penumbra, spec.decay); break;
    case 'RectAreaLight': light = new RectAreaLight(color, spec.intensity, spec.width, spec.height); break;
    case 'LightProbe':
      light = new LightProbe();
      light.intensity = spec.intensity;
      if (Array.isArray(spec.sh)) spec.sh.forEach((c, i) => light.sh.coefficients[i]?.copy(new Vector3(c[0], c[1], c[2])));
      break;
    default: light = new DirectionalLight(color, spec.intensity); break;
  }
  if (spec.power != null && 'power' in light) light.power = spec.power;
  if (spec.visible != null) light.visible = spec.visible;
  light.name = spec.name;
  light.userData = { spec };
  return light;
}

/** three.js class per material type. */
const MATERIAL_CLASSES = {
  BasicMaterial: MeshBasicMaterial,
  LambertMaterial: MeshLambertMaterial,
  PhongMaterial: MeshPhongMaterial,
  StandardMaterial: MeshStandardMaterial,
  PhysicalMaterial: MeshPhysicalMaterial,
  ToonMaterial: MeshToonMaterial,
  NormalMaterial: MeshNormalMaterial,
  MatcapMaterial: MeshMatcapMaterial,
  DepthMaterial: MeshDepthMaterial,
  DistanceMaterial: MeshDistanceMaterial,
  ShadowMaterial,
};

/**
 * three.js material for a resolved material spec. Colors multiply the per-node
 * instance colors, so the default white keeps the kind colors. Enum names
 * (`side=double`) become three.js constants; attributes the material does not
 * have are ignored.
 * @param {Record<string, any>} spec
 * @returns {Material}
 */
export function createMaterial(spec) {
  const { type, name, enabled, transparent, ...rest } = spec;
  void enabled;
  const Class = /** @type {any} */ (MATERIAL_CLASSES)[type] ?? MeshPhysicalMaterial;
  /** @type {any} */
  const material = new Class();
  for (const [k, v] of Object.entries(rest)) {
    const current = material[k];
    if (current === undefined || typeof current === 'function') continue;
    if (current?.isColor) current.set(v);
    else if (current?.isVector2) current.set(...(typeof v === 'number' ? [v, v] : v));
    else if (ENUM_VALUES[k] && typeof v === 'string') material[k] = ENUM_VALUES[k][v] ?? material[k];
    else material[k] = v;
  }
  material.transparent = transparent ?? material.opacity < 1;
  material.name = name;
  return material;
}

/**
 * @param {string} type `basic`, `pcf` or `vsm`
 */
export function shadowMapType(type) {
  if (type === 'basic') return BasicShadowMap;
  if (type === 'vsm') return VSMShadowMap;
  return PCFShadowMap;
}

// ------------------------------------------- renderer setup from model.advanced

/** @typedef {import('./index.js').ThreeRendererInstance} R */

/** @type {Promise<void> | null} loading the RectAreaLight tables (once per page) */
let rectAreaReady = null;

/**
 * Rebuild lights, named materials and shadow settings when `model.advanced` changed.
 * @param {R} r
 */
export function applyAdvanced(r) {
  const raw = r.ctx.viz?.graph?.meta?.advanced;
  const key = JSON.stringify(raw ?? null);
  if (key === r._advancedKey) return;
  r._advancedKey = key;
  const adv = resolveAdvanced(raw);
  r.advanced = adv;
  for (const obj of [...r.lights.children]) {
    obj.removeFromParent();
    /** @type {any} */ (obj).dispose?.();
  }
  for (const m of r.materials.values()) m.dispose();
  r.materials = new Map(adv.materials.map((spec) => [spec.name, createMaterial(spec)]));
  r.defaultMaterial = r.materials.values().next().value ?? r.nodeMaterial;
  const shadows = r.shadows;
  for (const spec of adv.lights) {
    const light = /** @type {any} */ (createLight(spec));
    if (shadows && spec.castShadow && light.shadow) {
      light.castShadow = true;
      light.shadow.mapSize.set(adv.shadow.mapSize, adv.shadow.mapSize);
      light.shadow.bias = adv.shadow.bias;
      light.shadow.normalBias = adv.shadow.normalBias;
      light.shadow.radius = adv.shadow.radius;
    }
    r.lights.add(light);
    if (light.target) r.lights.add(light.target);
  }
  if (adv.lights.some((l) => l.type === 'RectAreaLight')) initRectAreaLights(r);
  if (r.renderer?.shadowMap) {
    r.renderer.shadowMap.enabled = shadows;
    r.renderer.shadowMap.type = shadowMapType(adv.shadow.type);
  }
  // compiled programs depend on the lights and the shadow setup
  for (const m of [r.nodeMaterial, r.itemMaterial, ...r.materials.values()]) m.needsUpdate = true;
}

/**
 * Standard and physical materials need the area-light lookup tables from
 * three/addons (WebGL only); loaded once, the first time a RectAreaLight appears.
 * @param {R} r
 */
export function initRectAreaLights(r) {
  if (rectAreaReady || !r.renderer?.isWebGLRenderer) return;
  rectAreaReady = import('three/addons/lights/RectAreaLightUniformsLib.js')
    .then((mod) => {
      mod.RectAreaLightUniformsLib.init();
      for (const m of r.materials.values()) m.needsUpdate = true;
    })
    .catch(() => {});
}

/**
 * Named material of a node or edge (`material=` on the element or in its style).
 * @param {R} r
 * @param {{ data?: any, style?: Record<string, any> }} el
 */
export function materialFor(r, el) {
  const name = el.data?.material ?? el.style?.material;
  return name ? r.materials.get(name) : undefined;
}

/**
 * Put each light at its anchor (the `at` element, else the scene center) plus its x/y/z offset.
 * @param {R} r
 */
export function placeLights(r) {
  const scene = r.scene;
  if (!scene) return;
  const b = boundsInfo(scene.bounds);
  const radius = Math.max(b.width, b.height, scene.bounds.maxZ - scene.bounds.minZ) * 0.75 + 50;
  for (const obj of r.lights.children) {
    const light = /** @type {any} */ (obj);
    const spec = light.userData.spec;
    // ambient and hemisphere lights have no position (a hemisphere light's position is its up direction)
    if (!spec || light.isAmbientLight || light.isHemisphereLight || light.isLightProbe) continue;
    const anchor = (spec.at && (scene.nodeById.get(spec.at) ?? scene.groupById.get(spec.at))) || { x: b.cx, y: b.cy, z: b.cz };
    const target = r._pos(anchor.x, anchor.y, anchor.z);
    light.position.copy(target).add(new Vector3(spec.x ?? 0, spec.z ?? 0, spec.y ?? 0));
    if (light.target) {
      light.target.position.copy(target);
      light.target.updateMatrixWorld();
    }
    // area lights have no target object; they face their anchor
    if (light.isRectAreaLight && !light.position.equals(target)) light.lookAt(target);
    if (!light.castShadow) continue;
    const cam = light.shadow.camera;
    const dist = light.position.distanceTo(target);
    if (light.isDirectionalLight) {
      cam.left = -radius;
      cam.right = radius;
      cam.top = radius;
      cam.bottom = -radius;
    }
    cam.near = 1;
    cam.far = dist + radius * 2;
    cam.updateProjectionMatrix();
  }
}
