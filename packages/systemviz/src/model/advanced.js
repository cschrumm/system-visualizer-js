// SPDX-License-Identifier: Apache-2.0

/**
 * `model.advanced`: lights, named materials and shadow settings for 3D renderers.
 * The model stores only what the author wrote; {@link resolveAdvanced} fills in
 * the defaults below. Light positions are scene coordinates (z = elevation)
 * measured from an anchor: the element named by `at`, or the scene center.
 */

export const LIGHT_TYPES = /** @type {const} */ (['AmbientLight', 'DirectionalLight', 'PointLight', 'SpotLight', 'HemisphereLight', 'RectAreaLight', 'LightProbe']);
export const MATERIAL_TYPES = /** @type {const} */ ([
  'BasicMaterial', 'LambertMaterial', 'PhongMaterial', 'StandardMaterial', 'PhysicalMaterial', 'ToonMaterial',
  'NormalMaterial', 'MatcapMaterial', 'DepthMaterial', 'DistanceMaterial', 'ShadowMaterial',
]);
export const SHADOW_TYPES = /** @type {const} */ (['basic', 'pcf', 'vsm']);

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
 * @type {Record<string, Record<string, number>>}
 */
export const ENUM_VALUES = {
  side: { front: 0, back: 1, double: 2 },
  shadowSide: { front: 0, back: 1, double: 2 },
  blending: { none: 0, normal: 1, additive: 2, subtractive: 3, multiply: 4, custom: 5 },
  combine: { multiply: 0, mix: 1, add: 2 },
  normalMapType: { tangent: 0, object: 1 },
  depthPacking: { basic: 3200, rgba: 3201, rgb: 3202, rg: 3203 },
  depthFunc: { never: 0, always: 1, less: 2, lessEqual: 3, equal: 4, greaterEqual: 5, greater: 6, notEqual: 7 },
};

/**
 * @typedef {'color' | 'number' | 'boolean' | 'string' | 'enum' | 'vec2' | 'sh'} PropertyKind
 */

/**
 * @param {string} names  space-separated
 * @param {PropertyKind} kind
 * @returns {Record<string, PropertyKind>}
 */
const props = (names, kind) => Object.fromEntries(names.split(' ').map((n) => [n, kind]));

/** @typedef {Record<string, PropertyKind>} PropertyTable */

/**
 * Settings systemviz adds to every light and material.
 * @type {PropertyTable}
 */
const ENTRY_PROPERTIES = { ...props('type name', 'string'), enabled: 'boolean' };

/**
 * Scalar settings of three.js `Material`, shared by every material type.
 * @type {PropertyTable}
 */
const MATERIAL_BASE = {
  ...ENTRY_PROPERTIES,
  ...props('opacity alphaTest blendSrc blendDst blendEquation blendSrcAlpha blendDstAlpha blendEquationAlpha blendAlpha stencilWriteMask stencilFunc stencilRef stencilFuncMask stencilFail stencilZFail stencilZPass polygonOffsetFactor polygonOffsetUnits', 'number'),
  ...props('transparent alphaHash alphaToCoverage depthTest depthWrite stencilWrite clipIntersection clipShadows colorWrite polygonOffset dithering premultipliedAlpha forceSinglePass visible toneMapped vertexColors', 'boolean'),
  ...props('side shadowSide blending depthFunc', 'enum'),
  blendColor: 'color',
};

/** @type {PropertyTable} */
const WIRE = { wireframe: 'boolean', wireframeLinewidth: 'number' };
/** @type {PropertyTable} */
const DISPLACEMENT = props('displacementScale displacementBias', 'number');
/** @type {PropertyTable} */
const BUMP_NORMAL = { bumpScale: 'number', normalMapType: 'enum', normalScale: 'vec2', ...DISPLACEMENT };
/** @type {PropertyTable} */
const EMISSIVE = { emissive: 'color', emissiveIntensity: 'number' };
/** @type {PropertyTable} */
const LIGHT_AO = props('lightMapIntensity aoMapIntensity', 'number');
/** @type {PropertyTable} */
const ENV = { combine: 'enum', ...props('reflectivity refractionRatio', 'number') };
/** @type {PropertyTable} */
const LIT = { color: 'color', ...LIGHT_AO, ...EMISSIVE, ...BUMP_NORMAL, ...WIRE, flatShading: 'boolean', fog: 'boolean' };
/** @type {PropertyTable} */
const STANDARD = { ...LIT, ...props('roughness metalness envMapIntensity', 'number') };

/**
 * Scalar properties per material type: the settings of the three.js class
 * (`MeshPhongMaterial` for `PhongMaterial`, ...) that are colors, numbers,
 * booleans, enums or 2D vectors. Texture maps are not supported.
 * @type {Record<string, Record<string, PropertyKind>>}
 */
export const MATERIAL_PROPERTIES = {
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
 * @type {PropertyTable}
 */
const LIGHT_BASE = {
  ...ENTRY_PROPERTIES,
  at: 'string',
  ...props('x y z intensity', 'number'),
  color: 'color',
  ...props('visible castShadow', 'boolean'),
};

/**
 * Scalar properties per light type. `x`, `y`, `z` and `at` place the light
 * (see {@link resolveAdvanced}); `angle` is in degrees.
 * @type {Record<string, Record<string, PropertyKind>>}
 */
export const LIGHT_PROPERTIES = {
  AmbientLight: { ...LIGHT_BASE },
  DirectionalLight: { ...LIGHT_BASE },
  PointLight: { ...LIGHT_BASE, ...props('distance decay power', 'number') },
  SpotLight: { ...LIGHT_BASE, ...props('distance decay power angle penumbra', 'number') },
  HemisphereLight: { ...LIGHT_BASE, groundColor: 'color' },
  RectAreaLight: { ...LIGHT_BASE, ...props('width height power', 'number') },
  LightProbe: { ...LIGHT_BASE, sh: 'sh' },
};

/** Texture properties of three.js materials and lights; not supported in the model. */
export const TEXTURE_PROPERTIES = /** @type {const} */ ([
  'map', 'lightMap', 'aoMap', 'emissiveMap', 'bumpMap', 'normalMap', 'displacementMap', 'roughnessMap', 'metalnessMap',
  'alphaMap', 'envMap', 'specularMap', 'gradientMap', 'matcap', 'anisotropyMap', 'clearcoatMap', 'clearcoatRoughnessMap',
  'clearcoatNormalMap', 'iridescenceMap', 'iridescenceThicknessMap', 'sheenColorMap', 'sheenRoughnessMap', 'transmissionMap',
  'thicknessMap', 'specularIntensityMap', 'specularColorMap', 'envMapRotation', 'iridescenceThicknessRange',
]);

/** three.js classes that cannot shade a mesh, with the reason given by the validator. */
export const UNSUPPORTED_MATERIALS = {
  LineBasicMaterial: 'line materials cannot shade nodes or tube edges',
  LineDashedMaterial: 'line materials cannot shade nodes or tube edges',
  PointsMaterial: 'points materials cannot shade nodes or tube edges',
  SpriteMaterial: 'sprite materials cannot shade nodes or tube edges',
  ShaderMaterial: 'custom shaders are not supported',
  RawShaderMaterial: 'custom shaders are not supported',
};

/** CSS color keywords understood by three.js `Color.set()`. */
export const CSS_COLORS = new Set(`aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse
chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange
darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue
firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender
lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen
lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple
mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive
olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red
rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal
thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen`.split(/\s+/));

/**
 * Whether three.js `Color.set()` understands a value: `#rgb`, `#rrggbb`, `rgb()`, `hsl()`, a CSS color name or a 0xRRGGBB number.
 * @param {any} v
 */
export function isColorValue(v) {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v <= 0xffffff;
  if (typeof v !== 'string') return false;
  const s = v.trim().toLowerCase();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s) || /^(rgb|hsl)a?\(\s*[\d.%]+(\s*,\s*|\s+)[\d.%]+(\s*,\s*|\s+)[\d.%]+(\s*[,/]\s*[\d.%]+)?\s*\)$/.test(s) || CSS_COLORS.has(s);
}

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
 * Entries with their `type` in canonical form (`MeshPhongMaterial` -> `PhongMaterial`).
 * @param {Record<string, any>[] | undefined} entries
 */
function canonical(entries) {
  return (Array.isArray(entries) ? entries : []).map((e) => (e?.type ? { ...e, type: canonicalType(e.type) ?? e.type } : e));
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
  const lights = mergeByName(DEFAULT_LIGHTS, canonical(a.lights))
    .filter((l) => l.enabled !== false && LIGHT_DEFAULTS[l.type])
    .map((l) => ({ ...LIGHT_DEFAULTS[l.type], ...l }));
  const materials = mergeByName([], canonical(a.materials))
    .filter((m) => m.enabled !== false && MATERIAL_DEFAULTS[m.type])
    .map((m) => ({ ...MATERIAL_DEFAULTS[m.type], ...m }));
  return { lights, materials, shadow: { ...SHADOW_DEFAULTS, ...(a.shadow ?? {}) } };
}
