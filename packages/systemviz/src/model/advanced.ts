// SPDX-License-Identifier: Apache-2.0

/**
 * `model.advanced`: lights, named materials, shadow settings and renderer
 * effects (tone mapping, environment light, fog, ground, bloom) for 3D renderers.
 * The model stores only what the author wrote; {@link resolveAdvanced} fills in
 * the defaults below. Light positions are scene coordinates (z = elevation)
 * measured from an anchor: the element named by `at`, or the scene center.
 */

export const LIGHT_TYPES = ['AmbientLight', 'DirectionalLight', 'PointLight', 'SpotLight', 'HemisphereLight', 'RectAreaLight', 'LightProbe'] as const;
export const MATERIAL_TYPES = [
  'BasicMaterial', 'LambertMaterial', 'PhongMaterial', 'StandardMaterial', 'PhysicalMaterial', 'ToonMaterial',
  'NormalMaterial', 'MatcapMaterial', 'DepthMaterial', 'DistanceMaterial', 'ShadowMaterial',
] as const;
export const SHADOW_TYPES = ['basic', 'pcf', 'vsm'] as const;

/** Per-type defaults for lights. */
export const LIGHT_DEFAULTS = {
  AmbientLight: { color: '#ffffff', intensity: 1 },
  DirectionalLight: { color: '#ffffff', intensity: 1, x: 300, y: 400, z: 800, castShadow: false },
  PointLight: { color: '#ffffff', intensity: 1, x: 0, y: 0, z: 300, distance: 0, decay: 0, castShadow: false },
  SpotLight: { color: '#ffffff', intensity: 1, x: 0, y: 0, z: 300, distance: 0, decay: 0, angle: 30, penumbra: 0.2, castShadow: false },
  HemisphereLight: { color: '#ffffff', groundColor: '#444444', intensity: 1 },
  RectAreaLight: { color: '#ffffff', intensity: 1, x: 0, y: 0, z: 300, width: 200, height: 200 },
  LightProbe: { intensity: 1 },
};

const SURFACE = { opacity: 1, flatShading: false, wireframe: false };

/** Per-type defaults for materials. */
export const MATERIAL_DEFAULTS = {
  BasicMaterial: { color: '#ffffff', opacity: 1, wireframe: false },
  LambertMaterial: { color: '#ffffff', emissive: '#000000', ...SURFACE },
  PhongMaterial: { color: '#ffffff', specular: '#111111', shininess: 30, emissive: '#000000', ...SURFACE },
  StandardMaterial: { color: '#ffffff', roughness: 0.5, metalness: 0, emissive: '#000000', ...SURFACE },
  PhysicalMaterial: { color: '#ffffff', roughness: 0.5, metalness: 0, clearcoat: 0, clearcoatRoughness: 0, transmission: 0, ior: 1.5, thickness: 0, sheen: 0, emissive: '#000000', ...SURFACE },
  ToonMaterial: { color: '#ffffff', emissive: '#000000', opacity: 1, wireframe: false },
  NormalMaterial: { ...SURFACE },
  MatcapMaterial: { color: '#ffffff', ...SURFACE },
  DepthMaterial: { opacity: 1, wireframe: false },
  DistanceMaterial: { opacity: 1 },
  ShadowMaterial: { color: '#000000', opacity: 1 },
};

/**
 * Named values for three.js enum properties; the numbers are the three.js constants
 * (`DoubleSide`, `AdditiveBlending`, ...), which are accepted as well.
 */
export const ENUM_VALUES: Record<string, Record<string, number>> = {
  side: { front: 0, back: 1, double: 2 },
  shadowSide: { front: 0, back: 1, double: 2 },
  blending: { none: 0, normal: 1, additive: 2, subtractive: 3, multiply: 4, custom: 5 },
  combine: { multiply: 0, mix: 1, add: 2 },
  normalMapType: { tangent: 0, object: 1 },
  depthPacking: { basic: 3200, rgba: 3201, rgb: 3202, rg: 3203 },
  depthFunc: { never: 0, always: 1, less: 2, lessEqual: 3, equal: 4, greaterEqual: 5, greater: 6, notEqual: 7 },
};

export type PropertyKind = 'color' | 'number' | 'boolean' | 'string' | 'enum' | 'vec2' | 'sh';

/**
 * @param names  space-separated
 */
const props = (names: string, kind: PropertyKind): Record<string, PropertyKind> => Object.fromEntries(names.split(' ').map((n) => [n, kind]));

export type PropertyTable = Record<string, PropertyKind>;

/**
 * Settings systemviz adds to every light and material.
 */
const ENTRY_PROPERTIES: PropertyTable = { ...props('type name', 'string'), enabled: 'boolean' };

/**
 * Scalar settings of three.js `Material`, shared by every material type.
 */
const MATERIAL_BASE: PropertyTable = {
  ...ENTRY_PROPERTIES,
  ...props('opacity alphaTest blendSrc blendDst blendEquation blendSrcAlpha blendDstAlpha blendEquationAlpha blendAlpha stencilWriteMask stencilFunc stencilRef stencilFuncMask stencilFail stencilZFail stencilZPass polygonOffsetFactor polygonOffsetUnits', 'number'),
  ...props('transparent alphaHash alphaToCoverage depthTest depthWrite stencilWrite clipIntersection clipShadows colorWrite polygonOffset dithering premultipliedAlpha forceSinglePass visible toneMapped vertexColors', 'boolean'),
  ...props('side shadowSide blending depthFunc', 'enum'),
  blendColor: 'color',
};

const WIRE: PropertyTable = { wireframe: 'boolean', wireframeLinewidth: 'number' };
const DISPLACEMENT: PropertyTable = props('displacementScale displacementBias', 'number');
const BUMP_NORMAL: PropertyTable = { bumpScale: 'number', normalMapType: 'enum', normalScale: 'vec2', ...DISPLACEMENT };
const EMISSIVE: PropertyTable = { emissive: 'color', emissiveIntensity: 'number' };
const LIGHT_AO: PropertyTable = props('lightMapIntensity aoMapIntensity', 'number');
const ENV: PropertyTable = { combine: 'enum', ...props('reflectivity refractionRatio', 'number') };
const LIT: PropertyTable = { color: 'color', ...LIGHT_AO, ...EMISSIVE, ...BUMP_NORMAL, ...WIRE, flatShading: 'boolean', fog: 'boolean' };
const STANDARD: PropertyTable = { ...LIT, ...props('roughness metalness envMapIntensity', 'number') };

/**
 * Scalar properties per material type: the settings of the three.js class
 * (`MeshPhongMaterial` for `PhongMaterial`, ...) that are colors, numbers,
 * booleans, enums or 2D vectors. Texture maps are not supported.
 */
export const MATERIAL_PROPERTIES: Record<string, Record<string, PropertyKind>> = {
  BasicMaterial: { ...MATERIAL_BASE, color: 'color', ...LIGHT_AO, ...ENV, ...WIRE, fog: 'boolean' },
  LambertMaterial: { ...MATERIAL_BASE, ...LIT, ...ENV, envMapIntensity: 'number' },
  PhongMaterial: { ...MATERIAL_BASE, ...LIT, ...ENV, envMapIntensity: 'number', specular: 'color', shininess: 'number' },
  StandardMaterial: { ...MATERIAL_BASE, ...STANDARD },
  PhysicalMaterial: {
    ...MATERIAL_BASE,
    ...STANDARD,
    ...props('anisotropy anisotropyRotation clearcoat clearcoatRoughness dispersion ior iridescence iridescenceIOR reflectivity retroreflectivity sheen sheenRoughness specularIntensity thickness transmission attenuationDistance', 'number'),
    ...props('sheenColor attenuationColor specularColor', 'color'),
    clearcoatNormalScale: 'vec2',
  },
  ToonMaterial: { ...MATERIAL_BASE, color: 'color', ...LIGHT_AO, ...EMISSIVE, ...BUMP_NORMAL, ...WIRE, fog: 'boolean' },
  NormalMaterial: { ...MATERIAL_BASE, ...BUMP_NORMAL, ...WIRE, flatShading: 'boolean' },
  MatcapMaterial: { ...MATERIAL_BASE, color: 'color', ...BUMP_NORMAL, ...WIRE, flatShading: 'boolean', fog: 'boolean' },
  DepthMaterial: { ...MATERIAL_BASE, depthPacking: 'enum', ...DISPLACEMENT, ...WIRE },
  DistanceMaterial: { ...MATERIAL_BASE, ...DISPLACEMENT },
  ShadowMaterial: { ...MATERIAL_BASE, color: 'color', fog: 'boolean' },
};

/**
 * Settings of every light: systemviz's anchor and offset plus three.js `Light`.
 */
const LIGHT_BASE: PropertyTable = {
  ...ENTRY_PROPERTIES,
  at: 'string',
  ...props('x y z intensity', 'number'),
  color: 'color',
  ...props('visible castShadow', 'boolean'),
};

/**
 * Scalar properties per light type. `x`, `y`, `z` and `at` place the light
 * (see {@link resolveAdvanced}); `angle` is in degrees.
 */
export const LIGHT_PROPERTIES: Record<string, Record<string, PropertyKind>> = {
  AmbientLight: { ...LIGHT_BASE },
  DirectionalLight: { ...LIGHT_BASE },
  PointLight: { ...LIGHT_BASE, ...props('distance decay power', 'number') },
  SpotLight: { ...LIGHT_BASE, ...props('distance decay power angle penumbra', 'number') },
  HemisphereLight: { ...LIGHT_BASE, groundColor: 'color' },
  RectAreaLight: { ...LIGHT_BASE, ...props('width height power', 'number') },
  LightProbe: { ...LIGHT_BASE, sh: 'sh' },
};

/** Texture properties of three.js materials and lights; not supported in the model. */
export const TEXTURE_PROPERTIES = [
  'map', 'lightMap', 'aoMap', 'emissiveMap', 'bumpMap', 'normalMap', 'displacementMap', 'roughnessMap', 'metalnessMap',
  'alphaMap', 'envMap', 'specularMap', 'gradientMap', 'matcap', 'anisotropyMap', 'clearcoatMap', 'clearcoatRoughnessMap',
  'clearcoatNormalMap', 'iridescenceMap', 'iridescenceThicknessMap', 'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap',
  'thicknessMap', 'specularIntensityMap', 'specularColorMap', 'envMapRotation', 'iridescenceThicknessRange',
] as const;

/**
 * Material settings newer than the oldest supported three.js (r170, see the
 * `three` peer range), keyed `Type.property`, with the revision that added them.
 * On an older three.js the renderer skips them with a warning.
 */
export const PROPERTY_MIN_REVISION: Readonly<Record<string, number>> = {
  'MatcapMaterial.wireframe': 181,
  'MatcapMaterial.wireframeLinewidth': 181,
  'LambertMaterial.envMapIntensity': 183,
  'PhongMaterial.envMapIntensity': 183,
  'PhysicalMaterial.retroreflectivity': 186,
};

/** three.js classes that cannot shade a mesh, with the reason given by the validator. */
export const UNSUPPORTED_MATERIALS = {
  LineBasicMaterial: 'line materials cannot shade nodes or tube edges',
  LineDashedMaterial: 'line materials cannot shade nodes or tube edges',
  PointsMaterial: 'points materials cannot shade nodes or tube edges',
  SpriteMaterial: 'sprite materials cannot shade nodes or tube edges',
  ShaderMaterial: 'custom shaders are not supported',
  RawShaderMaterial: 'custom shaders are not supported',
};

export { CSS_COLORS, isColorValue } from '../util/color.js';

/** Lights every scene starts with; entries with the same name change them. */
export const DEFAULT_LIGHTS = [
  { type: 'AmbientLight', name: 'ambient', intensity: 1.6 },
  { type: 'DirectionalLight', name: 'sun', intensity: 1.4, castShadow: true },
];

export const SHADOW_DEFAULTS = { enabled: false, type: 'pcf', mapSize: 2048, bias: -0.0005, normalBias: 0.02, radius: 4, opacity: 0.25, receivers: 'layers' };

// ---------------------------------------------------------------- effects

/**
 * Tone mapping operators by name. The numbers are the three.js constants
 * (`NoToneMapping` ... `NeutralToneMapping`), used as numbers so a three.js
 * build without one of the names still loads.
 */
export const TONE_MAPPING_VALUES = { none: 0, linear: 1, reinhard: 2, cineon: 3, aces: 4, agx: 6, neutral: 7 } as const;
export const TONE_MAPPING_TYPES = Object.keys(TONE_MAPPING_VALUES) as (keyof typeof TONE_MAPPING_VALUES)[];
/** Built-in environments for image-based lighting: `room` is three.js' RoomEnvironment. */
export const ENVIRONMENT_PRESETS = ['room'] as const;

/** `tone-mapping`: how the renderer maps lit (HDR) colors to the screen. */
export const TONE_MAPPING_DEFAULTS = { enabled: false, type: 'neutral', exposure: 1 };
/** `environment`: image-based light and reflections for Standard and Physical materials. */
export const ENVIRONMENT_DEFAULTS = { enabled: false, preset: 'room', intensity: 1 };
/**
 * `fog` (perspective camera only): `color` defaults to the theme background;
 * `near`/`far` default to following the camera (clear up to the point it looks
 * at, full 1.25 scene radii behind it); a `density` switches to exponential fog.
 */
export const FOG_DEFAULTS: { enabled: boolean; color?: string | number; near?: number; far?: number; density?: number } = { enabled: false };
/**
 * `ground`: a lit plane under the lowest layer that receives shadows, with an
 * optional grid. `color` defaults to the theme's layer fill, `gridColor` to its
 * layer stroke; `margin` (1.5 × the scene's extent, at least 400) and `gridCell`
 * (a round size near 1/24 of the extent) are sized to the scene.
 */
export const GROUND_DEFAULTS: { enabled: boolean; color?: string | number; roughness: number; metalness: number; opacity: number; offset: number; margin?: number; grid: boolean; gridColor?: string | number; gridOpacity: number; gridCell?: number } = {
  enabled: false, roughness: 0.9, metalness: 0, opacity: 1, offset: 2, grid: true, gridOpacity: 0.5,
};
/**
 * `bloom`: glow around bright pixels (WebGL only). Only colors above
 * `threshold` (linear, before tone mapping) bloom; particles are drawn
 * `particleIntensity` times brighter so they clear it.
 */
export const BLOOM_DEFAULTS = { enabled: false, strength: 0.8, radius: 0.4, threshold: 1, particleIntensity: 5 };

/** The effect sections of `model.advanced`, in DSL order. */
export const EFFECT_SECTIONS = ['toneMapping', 'environment', 'fog', 'ground', 'bloom'] as const;
export type EffectSection = (typeof EFFECT_SECTIONS)[number];

const bool = { type: 'boolean' };
const nonNegative = { type: 'number', minimum: 0 };
const unit = { type: 'number', minimum: 0, maximum: 1 };
const color = { $ref: '#/$defs/color' };
/**
 * The settings of each effect section, as JSON Schema fragments: the published
 * schema and `validateModel()` both read them.
 */
export const EFFECT_SETTINGS: Readonly<Record<EffectSection, Record<string, Record<string, any>>>> = {
  toneMapping: { enabled: bool, type: { enum: TONE_MAPPING_TYPES }, exposure: nonNegative },
  environment: { enabled: bool, preset: { enum: [...ENVIRONMENT_PRESETS] }, intensity: nonNegative },
  fog: { enabled: bool, color, near: nonNegative, far: { type: 'number', exclusiveMinimum: 0 }, density: nonNegative },
  ground: {
    enabled: bool, color, roughness: unit, metalness: unit, opacity: unit, offset: nonNegative, margin: nonNegative,
    grid: bool, gridColor: color, gridOpacity: unit, gridCell: { type: 'number', exclusiveMinimum: 0 },
  },
  bloom: { enabled: bool, strength: nonNegative, radius: unit, threshold: nonNegative, particleIntensity: nonNegative },
};

/** Viewer switches in `advanced.flags`: `picking` (click flies to a node, Escape goes back). */
export const FLAG_DEFAULTS = { picking: true };
/** The flags `advanced.flags` accepts. */
export const FLAG_NAMES = Object.keys(FLAG_DEFAULTS) as (keyof typeof FLAG_DEFAULTS)[];

export const ADVANCED_DEFAULTS = {
  lights: DEFAULT_LIGHTS,
  materials: [],
  shadow: SHADOW_DEFAULTS,
  toneMapping: TONE_MAPPING_DEFAULTS,
  environment: ENVIRONMENT_DEFAULTS,
  fog: FOG_DEFAULTS,
  ground: GROUND_DEFAULTS,
  bloom: BLOOM_DEFAULTS,
  flags: FLAG_DEFAULTS,
};

const ALIASES: Record<string, string> = {};
for (const t of [...LIGHT_TYPES, ...MATERIAL_TYPES]) {
  const short = t.replace(/Light$|Material$/, '').toLowerCase();
  ALIASES[t.toLowerCase()] = t;
  ALIASES[short] = t;
  ALIASES[`mesh${t.toLowerCase()}`] = t;
}

/**
 * Canonical light or material type for a name such as `phong`, `PointLight` or `MeshPhysicalMaterial`.
 */
export function canonicalType(name: string): string | undefined {
  return ALIASES[String(name).toLowerCase()];
}

/**
 * Entries with their `type` in canonical form (`MeshPhongMaterial` -> `PhongMaterial`).
 */
function canonical(entries: Record<string, any>[] | undefined): Record<string, any>[] {
  return (Array.isArray(entries) ? entries : []).map((e) => (e?.type ? { ...e, type: canonicalType(e.type) ?? e.type } : e));
}

/**
 * Merge entries by name: a later entry changes an earlier one, or replaces it when the type differs.
 */
function mergeByName(base: Record<string, any>[], entries: Record<string, any>[]): Record<string, any>[] {
  const out: Record<string, any>[] = base.map((e) => ({ ...e }));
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
 */
export function resolveAdvanced(advanced?: any): {
  lights: Record<string, any>[];
  materials: Record<string, any>[];
  shadow: typeof SHADOW_DEFAULTS & Record<string, any>;
  toneMapping: typeof TONE_MAPPING_DEFAULTS;
  environment: typeof ENVIRONMENT_DEFAULTS;
  fog: typeof FOG_DEFAULTS;
  ground: typeof GROUND_DEFAULTS;
  bloom: typeof BLOOM_DEFAULTS;
  flags: typeof FLAG_DEFAULTS;
} {
  const a = advanced ?? {};
  const lightDefaults: Record<string, Record<string, any>> = LIGHT_DEFAULTS;
  const materialDefaults: Record<string, Record<string, any>> = MATERIAL_DEFAULTS;
  const lights = mergeByName(DEFAULT_LIGHTS, canonical(a.lights))
    .filter((l) => l.enabled !== false && lightDefaults[l.type])
    .map((l) => ({ ...lightDefaults[l.type], ...l }));
  const materials = mergeByName([], canonical(a.materials))
    .filter((m) => m.enabled !== false && materialDefaults[m.type])
    .map((m) => ({ ...materialDefaults[m.type], ...m }));
  const section = <T>(defaults: T, value: unknown): T => ({ ...defaults, ...(value && typeof value === 'object' ? value : {}) });
  return {
    lights,
    materials,
    shadow: section(SHADOW_DEFAULTS, a.shadow),
    toneMapping: section(TONE_MAPPING_DEFAULTS, a.toneMapping),
    environment: section(ENVIRONMENT_DEFAULTS, a.environment),
    fog: section(FOG_DEFAULTS, a.fog),
    ground: section(GROUND_DEFAULTS, a.ground),
    bloom: section(BLOOM_DEFAULTS, a.bloom),
    flags: section(FLAG_DEFAULTS, a.flags),
  };
}
