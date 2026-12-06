// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { MeshLambertMaterial, MeshPhongMaterial, MeshPhysicalMaterial, MeshNormalMaterial, TubeGeometry, ShadowMaterial, PCFShadowMap, VSMShadowMap } from 'three';
import { createSystemViz, validateModel, resolveAdvanced, SHADOW_DEFAULTS } from 'systemviz';
import { threeRenderer } from 'systemviz/three';
import { parse, stringify, DslError } from 'systemviz/dsl';
import { demoModel } from '../helpers/fixtures.js';
import { fakeRenderer } from '../helpers/fakes.js';

async function setup(model, options = {}) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const gl = { ...fakeRenderer(), shadowMap: { enabled: false, type: null } };
  const viz = createSystemViz(el, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => gl, labels: 'none', ...options }) });
  await viz.load(model);
  return { viz, r: viz.renderer, gl };
}

const withAdvanced = (advanced, extra = {}) => ({ ...demoModel(), advanced, ...extra });
const lightsOf = (r) => r.lights.children.filter((o) => o.userData.spec);
const lightNamed = (r, name) => lightsOf(r).find((l) => l.name === name);
const meshOf = (r, id) => r.nodeMeshes.find((m) => m.ids.includes(id)).mesh;

describe('DSL advanced block', () => {
  const src = `
advanced {
  lights {
    sun intensity=2 x=-300
    point lamp at=api z=120 color=#ffd27f
    SpotLight beam at=db angle=25 cast-shadow
    AmbientLight ambient enabled=false
  }
  materials { phong matte shininess=10; PhysicalMaterial glass transmission=0.8 opacity=0.9 }
  shadow map-size=1024
}
service api material=glass
service db
api -> db material=matte`;

  it('parses lights, materials and shadow with canonical types', () => {
    const m = parse(src);
    expect(m.advanced.lights).toEqual([
      { name: 'sun', intensity: 2, x: -300 },
      { type: 'PointLight', name: 'lamp', at: 'api', z: 120, color: '#ffd27f' },
      { type: 'SpotLight', name: 'beam', at: 'db', angle: 25, castShadow: true },
      { type: 'AmbientLight', name: 'ambient', enabled: false },
    ]);
    expect(m.advanced.materials.map((x) => x.type)).toEqual(['PhongMaterial', 'PhysicalMaterial']);
    expect(m.advanced.shadow).toEqual({ enabled: true, mapSize: 1024 });
    expect(m.nodes[0].material).toBe('glass');
    expect(m.edges[0].material).toBe('matte');
    expect(validateModel(m).valid).toBe(true);
  });
  it('round-trips through stringify', () => {
    const m = parse(src);
    const text = stringify(m);
    expect(text).toContain('advanced {\n  lights {\n    sun intensity=2 x=-300\n');
    expect(parse(text).advanced).toEqual(m.advanced);
    expect(parse(stringify({ nodes: [], advanced: { shadow: { mapSize: 512 } } })).advanced.shadow).toEqual({ enabled: false, mapSize: 512 });
  });
  it('turns shadows on with a bare `shadow` and merges repeated blocks', () => {
    const m = parse('advanced { shadow }\nadvanced {\n  materials { phong a }\n  materials { a shininess=5 }\n}');
    expect(m.advanced.shadow).toEqual({ enabled: true });
    expect(m.advanced.materials).toEqual([{ type: 'PhongMaterial', name: 'a', shininess: 5 }]);
  });
  it('reports unknown statements, types and names with line numbers', () => {
    expect(() => parse('advanced {\n  haze density=1\n}')).toThrow(/Expected "lights", "materials", "shadow", "tone-mapping", "environment", "fog", "ground", "bloom" or "flags".*line 2/);
    expect(() => parse('advanced {\n  lights {\n    LaserLight x\n  }\n}')).toThrow(DslError);
    expect(() => parse('advanced {\n  materials {\n    glass shininess=1\n  }\n}')).toThrow(/Unknown material type or name "glass".*line 3/);
    expect(() => parse('advanced {\n  lights { phong p }\n}')).toThrow(/Unknown light/);
    expect(() => parse('advanced lights')).toThrow(/Expected "\{" after "advanced"/);
  });
});

describe('advanced defaults and validation', () => {
  it('resolves the default ambient light and sun, overrides and removals', () => {
    const d = resolveAdvanced();
    expect(d.lights.map((l) => [l.type, l.name, l.intensity])).toEqual([['AmbientLight', 'ambient', 1.6], ['DirectionalLight', 'sun', 1.4]]);
    expect(d.lights[1]).toMatchObject({ x: 300, y: 400, z: 800, castShadow: true });
    expect(d.materials).toEqual([]);
    expect(d.shadow).toEqual(SHADOW_DEFAULTS);
    const r = resolveAdvanced({ lights: [{ name: 'sun', intensity: 3 }, { name: 'ambient', enabled: false }, { type: 'PointLight', name: 'p' }], materials: [{ type: 'NormalMaterial', name: 'n' }] });
    expect(r.lights.map((l) => l.name)).toEqual(['sun', 'p']);
    expect(r.lights[0].intensity).toBe(3);
    expect(r.lights[1]).toMatchObject({ intensity: 1, decay: 0, z: 300 });
    expect(r.materials[0]).toMatchObject({ name: 'n', opacity: 1 });
  });
  it('validates types, names, shadow settings and material references', () => {
    const paths = (m) => validateModel(m).errors.map((e) => e.path);
    expect(paths({ nodes: [], advanced: [] })).toEqual(['advanced']);
    expect(paths({ nodes: [], advanced: { lights: [{ type: 'LaserLight', name: 'x' }, { name: 'lamp' }] } })).toEqual(['advanced.lights[0].type', 'advanced.lights[1].type']);
    expect(paths({ nodes: [], advanced: { materials: [{ type: 'PhongMaterial', name: 'a' }, { type: 'PhongMaterial', name: 'a' }] } })).toEqual(['advanced.materials[1].name']);
    expect(paths({ nodes: [], advanced: { shadow: { type: 'soft', receivers: 'walls' } } })).toEqual(['advanced.shadow.type', 'advanced.shadow.receivers']);
    expect(paths({ nodes: [{ id: 'a', material: 'glass' }], edges: [{ from: 'a', to: 'a', material: 1 }], styles: { '#a': { material: 'x' } } })).toEqual(['nodes[0].material', 'edges[0].material', 'styles.#a.material']);
  });
});

describe('three renderer advanced settings', () => {
  it('keeps today\'s lighting and Lambert material without an advanced block', async () => {
    const { r, gl } = await setup(demoModel());
    expect(lightsOf(r).map((l) => [l.type, l.intensity])).toEqual([['AmbientLight', 1.6], ['DirectionalLight', 1.4]]);
    const sun = lightNamed(r, 'sun');
    const center = sun.target.position;
    expect(sun.position.clone().sub(center).toArray()).toEqual([300, 800, 400]);
    expect(meshOf(r, 'api').material).toBeInstanceOf(MeshLambertMaterial);
    expect(gl.shadowMap.enabled).toBe(false);
    expect(sun.castShadow).toBe(false);
  });
  it('builds lights from the model, anchored with `at`', async () => {
    const { r } = await setup(withAdvanced({ lights: [{ name: 'sun', intensity: 2 }, { name: 'ambient', enabled: false }, { type: 'PointLight', name: 'lamp', at: 'api', z: 120 }, { type: 'HemisphereLight', name: 'sky' }] }));
    expect(lightsOf(r).map((l) => l.name)).toEqual(['sun', 'lamp', 'sky']);
    expect(lightNamed(r, 'sun').intensity).toBe(2);
    const api = r.scene.nodeById.get('api');
    const p = r._pos(api.x, api.y, api.z);
    expect(lightNamed(r, 'lamp').position.toArray()).toEqual([p.x, p.y + 120, p.z]);
    expect(lightNamed(r, 'lamp').decay).toBe(0);
  });
  it('uses the first material as the default and `material=` per node', async () => {
    const model = withAdvanced({ materials: [{ type: 'PhongMaterial', name: 'matte', shininess: 10 }, { type: 'PhysicalMaterial', name: 'glass', opacity: 0.5 }, { type: 'NormalMaterial', name: 'debug' }] });
    model.nodes.find((n) => n.id === 'api').material = 'glass';
    model.styles = { '#db': { material: 'debug' } };
    const { r } = await setup(model);
    expect(meshOf(r, 'web').material).toBeInstanceOf(MeshPhongMaterial);
    expect(meshOf(r, 'web').material.shininess).toBe(10);
    const glass = meshOf(r, 'api');
    expect(glass.material).toBeInstanceOf(MeshPhysicalMaterial);
    expect(glass.material.transparent).toBe(true);
    // its own instanced mesh, so picking still maps the instance to the id
    expect(r.nodeMeshes.find((m) => m.mesh === glass).ids).toEqual(['api']);
    expect(meshOf(r, 'db').material).toBeInstanceOf(MeshNormalMaterial);
  });
  it('draws edges with a material as tinted tubes', async () => {
    const model = withAdvanced({ materials: [{ type: 'PhongMaterial', name: 'pipe' }] });
    model.edges[0].material = 'pipe';
    const { r } = await setup(model);
    const tubes = r.disposables.filter((o) => o.userData.type === 'edge-tube');
    expect(tubes).toHaveLength(1);
    expect(tubes[0].geometry).toBeInstanceOf(TubeGeometry);
    const edge = r.scene.edges.find((e) => e.data.material === 'pipe');
    expect(tubes[0].material.color.getHexString()).toBe(r._tmpColor.set(edge.style.color).getHexString());
    expect(tubes[0].material).not.toBe(r.materials.get('pipe'));
  });
  it('enables shadows from the model: shadow map, casting sun and catcher planes', async () => {
    const { r, gl } = await setup(withAdvanced({ shadow: { enabled: true, type: 'vsm', mapSize: 1024 } }));
    expect(gl.shadowMap).toEqual({ enabled: true, type: VSMShadowMap });
    const sun = lightNamed(r, 'sun');
    expect(sun.castShadow).toBe(true);
    expect(sun.shadow.mapSize.x).toBe(1024);
    expect(sun.shadow.camera.right).toBeGreaterThan(0);
    const catchers = r.disposables.filter((o) => o.userData.type === 'shadow');
    expect(catchers).toHaveLength(r.scene.layers.length);
    expect(catchers[0].material).toBeInstanceOf(ShadowMaterial);
    expect(meshOf(r, 'api').castShadow).toBe(true);
  });
  it('puts one ground catcher down with receivers=ground, and the shadows option overrides the model', async () => {
    const { r } = await setup(withAdvanced({ shadow: { enabled: true, receivers: 'ground' } }));
    expect(r.disposables.filter((o) => o.userData.type === 'shadow')).toHaveLength(1);
    const off = await setup(withAdvanced({ shadow: { enabled: true } }), { shadows: false });
    expect(off.gl.shadowMap.enabled).toBe(false);
    expect(off.r.disposables.some((o) => o.userData.type === 'shadow')).toBe(false);
    const on = await setup(demoModel(), { shadows: true });
    expect(on.gl.shadowMap).toEqual({ enabled: true, type: PCFShadowMap });
  });
  it('rebuilds when the advanced block changes and disposes on dispose', async () => {
    const { viz, r } = await setup(withAdvanced({ materials: [{ type: 'PhongMaterial', name: 'a' }] }));
    const before = r.materials.get('a');
    let disposed = false;
    before.addEventListener('dispose', () => (disposed = true));
    await viz.load(withAdvanced({ materials: [{ type: 'NormalMaterial', name: 'a' }], lights: [{ type: 'PointLight', name: 'p' }] }));
    expect(disposed).toBe(true);
    expect(meshOf(r, 'web').material).toBeInstanceOf(MeshNormalMaterial);
    expect(lightsOf(r).map((l) => l.name)).toEqual(['ambient', 'sun', 'p']);
    const now = r.materials.get('a');
    let nowDisposed = false;
    now.addEventListener('dispose', () => (nowDisposed = true));
    viz.dispose();
    expect(nowDisposed).toBe(true);
  });
});

describe('every three.js light and material type', () => {
  it('builds each material and light class', async () => {
    const THREE = await import('three');
    const { MATERIAL_TYPES, LIGHT_TYPES } = await import('systemviz');
    const materials = MATERIAL_TYPES.map((type, i) => ({ type, name: `m${i}`, side: 'double' }));
    const lights = LIGHT_TYPES.map((type, i) => ({ type, name: `l${i}` }));
    const { r } = await setup(withAdvanced({ materials, lights }));
    for (const [i, type] of MATERIAL_TYPES.entries()) {
      const m = r.materials.get(`m${i}`);
      expect(m).toBeInstanceOf(THREE[type] ?? THREE[`Mesh${type}`]);
      expect(m.side).toBe(THREE.DoubleSide);
    }
    for (const [i, type] of LIGHT_TYPES.entries()) expect(lightNamed(r, `l${i}`)).toBeInstanceOf(THREE[type]);
  });
});

describe('effect sections: tone mapping, environment, fog, ground, bloom', () => {
  const src = `
advanced {
  tone-mapping agx exposure=1.2
  environment room intensity=0.5
  fog color=#070b14 near=100 far=900
  ground color=#0b0f17 roughness=0.8 grid=false
  bloom strength=0.6 threshold=0.9
}`;
  it('parses each statement, turning the section on; bare names pick the operator and preset', () => {
    const m = parse(src);
    expect(m.advanced).toEqual({
      toneMapping: { enabled: true, type: 'agx', exposure: 1.2 },
      environment: { enabled: true, preset: 'room', intensity: 0.5 },
      fog: { enabled: true, color: '#070b14', near: 100, far: 900 },
      ground: { enabled: true, color: '#0b0f17', roughness: 0.8, grid: false },
      bloom: { enabled: true, strength: 0.6, threshold: 0.9 },
    });
    expect(parse('advanced { toneMapping type=aces }').advanced.toneMapping).toEqual({ enabled: true, type: 'aces' });
    expect(parse('advanced { bloom enabled=false }').advanced.bloom).toEqual({ enabled: false });
  });
  it('round-trips through stringify', () => {
    const m = parse(src);
    const text = stringify(m);
    expect(text).toContain('  tone-mapping type=agx exposure=1.2\n');
    expect(text).toContain('  ground color=#0b0f17 roughness=0.8 grid=false\n');
    expect(parse(text).advanced).toEqual(m.advanced);
    expect(validateModel(m)).toEqual({ valid: true, errors: [] });
  });
  it('resolves defaults: every effect off, sized and colored from the scene and theme when on', () => {
    const d = resolveAdvanced();
    expect(d.toneMapping).toEqual({ enabled: false, type: 'neutral', exposure: 1 });
    expect(d.environment).toEqual({ enabled: false, preset: 'room', intensity: 1 });
    expect(d.fog).toEqual({ enabled: false });
    expect(d.ground).toMatchObject({ enabled: false, roughness: 0.9, grid: true });
    expect(d.ground.color).toBeUndefined();
    expect(d.bloom).toEqual({ enabled: false, strength: 0.8, radius: 0.4, threshold: 1, particleIntensity: 5 });
    expect(resolveAdvanced({ bloom: { enabled: true, strength: 2 } }).bloom).toMatchObject({ enabled: true, strength: 2, radius: 0.4 });
  });
  it('validates every setting, with suggestions for misspelled ones', () => {
    const r = validateModel({
      nodes: [],
      advanced: {
        toneMapping: { type: 'filmic', exposure: -1 },
        environment: { preset: 'studio' },
        fog: { near: 500, far: 400, colour: 'red' },
        ground: { roughness: 2, gridColor: 'nope', gird: true },
        bloom: 'on',
      },
    });
    expect(r.errors.map((e) => `${e.path}: ${e.message}`)).toEqual([
      'advanced.toneMapping.type: type must be one of none, linear, reinhard, cineon, aces, agx, neutral',
      'advanced.toneMapping.exposure: exposure must be at least 0',
      'advanced.environment.preset: preset must be one of room',
      'advanced.fog.colour: fog has no setting "colour" (did you mean "color"?)',
      'advanced.fog.far: far must be greater than near',
      'advanced.ground.roughness: roughness must be at most 1',
      'advanced.ground.gridColor: gridColor must be a color (#rrggbb, rgb(), hsl(), a CSS color name or a number)',
      'advanced.ground.gird: ground has no setting "gird" (did you mean "grid"?)',
      'advanced.bloom: bloom must be an object',
    ]);
    const strict = validateModel({ nodes: [], advanced: { blom: {} } }, { strict: true });
    expect(strict.errors.map((e) => e.message)).toEqual(['unknown property "blom" (did you mean "bloom"?)']);
  });
});
