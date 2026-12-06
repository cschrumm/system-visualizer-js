import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { validateModel, isColorValue, LIGHT_TYPES, MATERIAL_TYPES, LIGHT_PROPERTIES, MATERIAL_PROPERTIES, ENUM_VALUES, MATERIAL_DEFAULTS, LIGHT_DEFAULTS, PROPERTY_MIN_REVISION, resolveAdvanced, TONE_MAPPING_VALUES } from 'systemviz';

// systemviz settings that are not three.js properties
const EXTRAS = new Set(['type', 'name', 'enabled', 'at', 'x', 'y', 'z', 'sh']);
const threeClass = (type) => THREE[type] ?? THREE[`Mesh${type}`];
const paths = (r) => r.errors.map((e) => e.path);

describe('light and material property tables', () => {
  it('cover every type', () => {
    expect(Object.keys(LIGHT_PROPERTIES).sort()).toEqual([...LIGHT_TYPES].sort());
    expect(Object.keys(MATERIAL_PROPERTIES).sort()).toEqual([...MATERIAL_TYPES].sort());
    expect(Object.keys(LIGHT_DEFAULTS).sort()).toEqual([...LIGHT_TYPES].sort());
    expect(Object.keys(MATERIAL_DEFAULTS).sort()).toEqual([...MATERIAL_TYPES].sort());
  });
  it.each([...MATERIAL_TYPES])('%s lists only properties of the three.js class', (type) => {
    const m = new (threeClass(type))();
    for (const prop of Object.keys(MATERIAL_PROPERTIES[type])) {
      if (EXTRAS.has(prop)) continue;
      // settings newer than the installed three.js must be missing from it, all others present
      const since = PROPERTY_MIN_REVISION[`${type}.${prop}`];
      expect(prop in m, `${type}.${prop} (three r${THREE.REVISION})`).toBe(!since || Number(THREE.REVISION) >= since);
    }
  });
  it.each([...LIGHT_TYPES])('%s lists only properties of the three.js class', (type) => {
    const l = new THREE[type]();
    for (const prop of Object.keys(LIGHT_PROPERTIES[type])) {
      if (EXTRAS.has(prop)) continue;
      expect(prop in l, `${type}.${prop}`).toBe(true);
    }
  });
  it('maps enum names to the three.js constants', () => {
    expect(ENUM_VALUES.side).toEqual({ front: THREE.FrontSide, back: THREE.BackSide, double: THREE.DoubleSide });
    expect(ENUM_VALUES.blending.additive).toBe(THREE.AdditiveBlending);
    expect(ENUM_VALUES.combine.mix).toBe(THREE.MixOperation);
    expect(ENUM_VALUES.normalMapType.object).toBe(THREE.ObjectSpaceNormalMap);
    expect(ENUM_VALUES.depthPacking.rgba).toBe(THREE.RGBADepthPacking);
    expect(ENUM_VALUES.depthFunc.lessEqual).toBe(THREE.LessEqualDepth);
  });
});

describe('validateModel: advanced lights and materials', () => {
  it('accepts every type by short name and by three.js class name', () => {
    const materials = MATERIAL_TYPES.flatMap((t, i) => [{ type: t, name: `a${i}` }, { type: threeClass(t).name, name: `b${i}` }]);
    const lights = LIGHT_TYPES.map((t, i) => ({ type: t, name: `l${i}` }));
    const r = validateModel({ advanced: { lights, materials } });
    expect(r.errors).toEqual([]);
  });
  it('canonicalizes three.js class names when resolving', () => {
    const adv = resolveAdvanced({ materials: [{ type: 'MeshStandardMaterial', name: 'm' }], lights: [{ type: 'RectAreaLight', name: 'panel' }] });
    expect(adv.materials[0]).toMatchObject({ type: 'StandardMaterial', roughness: 0.5 });
    expect(adv.lights.find((l) => l.name === 'panel')).toMatchObject({ width: 200, height: 200 });
  });
  it('accepts valid scalar settings, enum names and constants', () => {
    const r = validateModel({
      advanced: {
        lights: [
          { name: 'sun', intensity: 2, color: 'skyblue', castShadow: true },
          { type: 'SpotLight', name: 's', angle: 20, penumbra: 0.5, power: 100 },
          { type: 'LightProbe', name: 'p', sh: Array.from({ length: 9 }, () => [0.1, 0.1, 0.1]) },
        ],
        materials: [
          { type: 'PhysicalMaterial', name: 'glass', transmission: 0.9, sheenColor: '#ff0000', side: 'double', clearcoatNormalScale: [1, 1] },
          { type: 'ToonMaterial', name: 'toon', color: 0x22cc88, blending: 2, normalScale: 0.5 },
          { type: 'DepthMaterial', name: 'depth', depthPacking: 'rgba' },
        ],
      },
    });
    expect(r.errors).toEqual([]);
  });
  it('rejects unknown properties, wrong value types, textures and non-mesh materials', () => {
    const r = validateModel({
      advanced: {
        lights: [{ name: 'sun', groundColor: '#fff' }, { type: 'PointLight', name: 'p', distance: 'far' }, { type: 'LightProbe', name: 'q', sh: [1, 2] }],
        materials: [
          { type: 'StandardMaterial', name: 'a', shininess: 30, map: 'tex.png' },
          { type: 'PhongMaterial', name: 'b', color: 'notacolor', flatShading: 'yes', side: 'sideways' },
          { type: 'LineBasicMaterial', name: 'c' },
          { type: 'FancyMaterial', name: 'd' },
        ],
      },
    });
    expect(paths(r)).toEqual([
      'advanced.lights[0].groundColor',
      'advanced.lights[1].distance',
      'advanced.lights[2].sh',
      'advanced.materials[0].shininess',
      'advanced.materials[0].map',
      'advanced.materials[1].color',
      'advanced.materials[1].flatShading',
      'advanced.materials[1].side',
      'advanced.materials[2].type',
      'advanced.materials[3].type',
    ]);
    expect(r.errors[4].message).toContain('texture');
    expect(r.errors[8].message).toContain('not supported');
  });
  it('checks orthogonal on nodes', () => {
    expect(validateModel({ nodes: [{ id: 'q', kind: 'queue', orthogonal: true }] }).valid).toBe(true);
    expect(paths(validateModel({ nodes: [{ id: 'q', kind: 'queue', orthogonal: 'yes' }] }))).toEqual(['nodes[0].orthogonal']);
  });
});

describe('isColorValue', () => {
  it('accepts what three.js Color.set understands', () => {
    for (const c of ['#fff', '#a1b2c3', 'rgb(1, 2, 3)', 'rgba(1,2,3,0.5)', 'hsl(120, 50%, 50%)', 'rebeccapurple', 'White', 0xff00ff]) expect(isColorValue(c), String(c)).toBe(true);
    for (const c of ['#ff', 'amber', 'rgb(1,2)', -1, 0x1000000, null, true]) expect(isColorValue(c), String(c)).toBe(false);
  });
});

describe('effect constants match the installed three.js', () => {
  // CI runs these against the oldest supported three.js (r170) and the latest
  it('tone mapping operators are the three.js constants', () => {
    expect(TONE_MAPPING_VALUES).toEqual({
      none: THREE.NoToneMapping,
      linear: THREE.LinearToneMapping,
      reinhard: THREE.ReinhardToneMapping,
      cineon: THREE.CineonToneMapping,
      aces: THREE.ACESFilmicToneMapping,
      agx: THREE.AgXToneMapping,
      neutral: THREE.NeutralToneMapping,
    });
  });
  it('scenes have an environment intensity', () => {
    expect('environmentIntensity' in new THREE.Scene()).toBe(true);
  });
});

