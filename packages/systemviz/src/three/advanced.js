// SPDX-License-Identifier: Apache-2.0
import { ENUM_VALUES } from '../model/advanced.js';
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
