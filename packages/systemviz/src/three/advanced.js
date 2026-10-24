// SPDX-License-Identifier: Apache-2.0
import {
  AmbientLight,
  DirectionalLight,
  PointLight,
  SpotLight,
  HemisphereLight,
  MeshPhongMaterial,
  MeshPhysicalMaterial,
  MeshNormalMaterial,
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
    default: light = new DirectionalLight(color, spec.intensity); break;
  }
  light.name = spec.name;
  light.userData = { spec };
  return light;
}

/**
 * three.js material for a resolved material spec. Colors multiply the per-node
 * instance colors, so the default white keeps the kind colors. Attributes the
 * material does not have are ignored.
 * @param {Record<string, any>} spec
 * @returns {Material}
 */
export function createMaterial(spec) {
  const { type, name, enabled, transparent, ...rest } = spec;
  void enabled;
  /** @type {any} */
  const material = type === 'NormalMaterial' ? new MeshNormalMaterial() : type === 'PhongMaterial' ? new MeshPhongMaterial() : new MeshPhysicalMaterial();
  for (const [k, v] of Object.entries(rest)) {
    const current = material[k];
    if (current === undefined || typeof current === 'function') continue;
    if (current?.isColor) current.set(v);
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
