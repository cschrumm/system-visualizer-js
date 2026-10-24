// SPDX-License-Identifier: Apache-2.0

/**
 * `model.advanced`: lights, named materials and shadow settings for 3D renderers.
 * The model stores only what the author wrote; {@link resolveAdvanced} fills in
 * the defaults below. Light positions are scene coordinates (z = elevation)
 * measured from an anchor: the element named by `at`, or the scene center.
 */

export const LIGHT_TYPES = /** @type {const} */ (['AmbientLight', 'DirectionalLight', 'PointLight', 'SpotLight', 'HemisphereLight']);
export const MATERIAL_TYPES = /** @type {const} */ (['PhongMaterial', 'PhysicalMaterial', 'NormalMaterial']);
export const SHADOW_TYPES = /** @type {const} */ (['basic', 'pcf', 'vsm']);

/** Per-type defaults for lights. */
export const LIGHT_DEFAULTS = {
  AmbientLight: { color: '#ffffff', intensity: 1 },
  DirectionalLight: { color: '#ffffff', intensity: 1, x: 300, y: 400, z: 800, castShadow: false },
  PointLight: { color: '#ffffff', intensity: 1, x: 0, y: 0, z: 300, distance: 0, decay: 0, castShadow: false },
  SpotLight: { color: '#ffffff', intensity: 1, x: 0, y: 0, z: 300, distance: 0, decay: 0, angle: 30, penumbra: 0.2, castShadow: false },
  HemisphereLight: { color: '#ffffff', groundColor: '#444444', intensity: 1 },
};

/** Per-type defaults for materials. */
export const MATERIAL_DEFAULTS = {
  PhongMaterial: { color: '#ffffff', specular: '#111111', shininess: 30, emissive: '#000000', opacity: 1, flatShading: false, wireframe: false },
  PhysicalMaterial: { color: '#ffffff', roughness: 0.5, metalness: 0, clearcoat: 0, clearcoatRoughness: 0, transmission: 0, ior: 1.5, thickness: 0, sheen: 0, emissive: '#000000', opacity: 1, flatShading: false, wireframe: false },
  NormalMaterial: { opacity: 1, flatShading: false, wireframe: false },
};

/** Lights every scene starts with; entries with the same name change them. */
export const DEFAULT_LIGHTS = [
  { type: 'AmbientLight', name: 'ambient', intensity: 1.6 },
  { type: 'DirectionalLight', name: 'sun', intensity: 1.4, castShadow: true },
];

export const SHADOW_DEFAULTS = { enabled: false, type: 'pcf', mapSize: 2048, bias: -0.0005, normalBias: 0.02, radius: 4, opacity: 0.25, receivers: 'layers' };

export const ADVANCED_DEFAULTS = { lights: DEFAULT_LIGHTS, materials: [], shadow: SHADOW_DEFAULTS };

/** @type {Record<string, string>} */
const ALIASES = {};
for (const t of [...LIGHT_TYPES, ...MATERIAL_TYPES]) {
  const short = t.replace(/Light$|Material$/, '').toLowerCase();
  ALIASES[t.toLowerCase()] = t;
  ALIASES[short] = t;
  ALIASES[`mesh${t.toLowerCase()}`] = t;
}

/**
 * Canonical light or material type for a name such as `phong`, `PointLight` or `MeshPhysicalMaterial`.
 * @param {string} name
 * @returns {string | undefined}
 */
export function canonicalType(name) {
  return ALIASES[String(name).toLowerCase()];
}

/**
 * Merge entries by name: a later entry changes an earlier one, or replaces it when the type differs.
 * @param {Record<string, any>[]} base
 * @param {Record<string, any>[]} entries
 */
function mergeByName(base, entries) {
  const out = base.map((e) => ({ ...e }));
  for (const e of entries ?? []) {
    const i = out.findIndex((x) => x.name === e.name);
    if (i < 0) out.push({ ...e });
    else if (e.type && e.type !== out[i].type) out[i] = { ...e };
    else Object.assign(out[i], e);
  }
  return out;
}

/**
 * Fill in defaults for `model.advanced`. Lights and materials with `enabled: false` are dropped.
 * @param {any} [advanced]
 * @returns {{ lights: Record<string, any>[], materials: Record<string, any>[], shadow: typeof SHADOW_DEFAULTS & Record<string, any> }}
 */
export function resolveAdvanced(advanced) {
  const a = advanced ?? {};
  const lights = mergeByName(DEFAULT_LIGHTS, a.lights)
    .filter((l) => l.enabled !== false && LIGHT_DEFAULTS[l.type])
    .map((l) => ({ ...LIGHT_DEFAULTS[l.type], ...l }));
  const materials = mergeByName([], a.materials)
    .filter((m) => m.enabled !== false && MATERIAL_DEFAULTS[m.type])
    .map((m) => ({ ...MATERIAL_DEFAULTS[m.type], ...m }));
  return { lights, materials, shadow: { ...SHADOW_DEFAULTS, ...(a.shadow ?? {}) } };
}
