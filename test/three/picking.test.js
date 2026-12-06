// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { createSystemViz, validateModel, resolveAdvanced, schema } from 'systemviz';
import { threeRenderer } from 'systemviz/three';
import { parse, stringify } from 'systemviz/dsl';
import { demoModel, clock } from '../helpers/fixtures.js';
import { fakeRenderer } from '../helpers/fakes.js';

async function setup(model, options = {}) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const gl = fakeRenderer();
  const viz = createSystemViz(el, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => gl, labels: 'none', transition: 100, ...options }) });
  await viz.load(model);
  return { viz, r: viz.renderer, gl, c: clock(viz) };
}

const withPicking = (picking = true) => ({ ...demoModel(), view: { picking } });
const withFlags = (flags) => ({ ...demoModel(), advanced: { flags } });
/** normalized device coordinates of a point on the node's top face */
const ndcOf = (r, id, lift = 0) => {
  const n = r.scene.nodeById.get(id);
  const p = r._pos(n.x, n.y, n.z);
  p.y += n.depth + lift;
  r.camera.updateMatrixWorld();
  p.project(r.camera);
  return [p.x, p.y];
};
const escape = (target = window) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
const targetOf = (r) => r._camTarget;
const expectAt = (r, id) => {
  const n = r.scene.nodeById.get(id);
  const p = r._pos(n.x, n.y, n.z);
  expect(targetOf(r).x).toBeCloseTo(p.x, 3);
  expect(targetOf(r).z).toBeCloseTo(p.z, 3);
};

describe('DSL view picking', () => {
  it('parses `view picking` into model.view and round-trips it', () => {
    expect(parse('service a\nview picking').view).toEqual({ picking: true });
    expect(parse('view picking=false').view).toEqual({ picking: false });
    expect(stringify(parse('service a\nview picking'))).toContain('view picking\n');
    expect(parse(stringify(parse('view picking=false'))).view).toEqual({ picking: false });
  });
  it('validates view.picking', () => {
    expect(validateModel({ nodes: [], view: { picking: true } }).valid).toBe(true);
    expect(validateModel({ nodes: [], view: { picking: 'yes' } }).errors[0].path).toBe('view.picking');
  });
});

describe('three renderer picking', () => {
  it('focus pushes picks, unfocus pops back to the previous pick and then the overview', async () => {
    const { viz, r, c } = await setup(withPicking());
    const home = targetOf(r).clone();
    const events = [];
    viz.on('focus', (e) => events.push(e));
    expect(viz.focus('api')).toEqual(['api']);
    c.advance(200);
    expectAt(r, 'api');
    expect(r.ortho.zoom).toBeGreaterThan(1);
    viz.focus('api'); // same node twice is one entry
    expect(viz.focus('db')).toEqual(['api', 'db']);
    c.advance(200);
    expectAt(r, 'db');
    expect(viz.unfocus()).toEqual(['api']);
    c.advance(200);
    expectAt(r, 'api');
    expect(viz.unfocus()).toEqual([]);
    c.advance(200);
    expect(targetOf(r).distanceTo(home)).toBeCloseTo(0, 3);
    expect(r.ortho.zoom).toBe(1);
    expect(events.at(-1)).toEqual({ id: null, picks: [] });
    expect(viz.focus('nope')).toEqual([]);
    viz.focus('api');
    viz.focus('db');
    expect(viz.unfocus({ all: true })).toEqual([]);
  });
  it('animates the camera over the transition', async () => {
    const { viz, r, c } = await setup(withPicking());
    viz.focus('db');
    c.advance(16);
    expect(r._camTween).not.toBeNull();
    c.advance(200);
    expect(r._camTween).toBeNull();
  });
  it('perspective camera keeps its direction and moves closer', async () => {
    const { viz, r, c } = await setup(withPicking());
    r.setCamera('perspective');
    const before = r.persp.position.distanceTo(targetOf(r));
    viz.focus('api');
    c.advance(200);
    expectAt(r, 'api');
    expect(r.persp.position.distanceTo(targetOf(r))).toBeLessThan(before);
  });
  it('click focuses and Escape goes back when the model enables picking', async () => {
    const { viz, r, c } = await setup(withPicking());
    const canvas = r.domElement;
    const pick = vi.spyOn(r.nodeMeshes[0].mesh, 'raycast').mockImplementation((ray, hits) => hits.push({ distance: 1, object: r.nodeMeshes[0].mesh, instanceId: 0 }));
    const id = r.nodeMeshes[0].ids[0];
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 5, clientY: 5 }));
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 5, clientY: 5 }));
    expect(viz.selected).toBe(id);
    expect(r.picks.map((p) => p.id)).toEqual([id]);
    // a drag (orbit) does not focus
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 5, clientY: 5 }));
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 5 }));
    expect(r.picks).toHaveLength(1);
    // Escape typed into an input is ignored
    const input = document.createElement('input');
    document.body.appendChild(input);
    escape(input);
    expect(r.picks).toHaveLength(1);
    escape();
    expect(r.picks).toHaveLength(0);
    c.advance(200);
    pick.mockRestore();
    viz.dispose();
    viz.focus = vi.fn();
    escape();
    expect(viz.focus).not.toHaveBeenCalled();
  });
  it('clicks only select when advanced.flags.picking is false', async () => {
    const { viz, r } = await setup(withFlags({ picking: false }));
    expect(r.picking).toBe(false);
    vi.spyOn(r.nodeMeshes[0].mesh, 'raycast').mockImplementation((ray, hits) => hits.push({ distance: 1, object: r.nodeMeshes[0].mesh, instanceId: 0 }));
    r.domElement.dispatchEvent(new MouseEvent('click', { clientX: 5, clientY: 5 }));
    expect(viz.selected).toBe(r.nodeMeshes[0].ids[0]);
    expect(r.picks).toHaveLength(0);
  });
  it('the renderer option overrides the model', async () => {
    const { r } = await setup(withPicking(true), { picking: false });
    expect(r.picking).toBe(false);
    const on = await setup(withFlags({ picking: false }), { picking: true });
    expect(on.r.picking).toBe(true);
  });
  it('refocuses the current pick after a relayout', async () => {
    const { viz, r, c } = await setup(withPicking());
    viz.focus('db');
    c.advance(200);
    await viz.relayout({ direction: 'RIGHT' });
    c.advance(200);
    expectAt(r, 'db');
  });
});

describe('advanced.flags.picking', () => {
  it('is on by default', async () => {
    expect(resolveAdvanced(undefined).flags).toEqual({ picking: true });
    expect(resolveAdvanced({ flags: { picking: false } }).flags).toEqual({ picking: false });
    const { r } = await setup(demoModel());
    expect(r.picking).toBe(true);
  });
  it('wins over the older view.picking, which still works on its own', async () => {
    expect((await setup({ ...withFlags({ picking: false }), view: { picking: true } })).r.picking).toBe(false);
    expect((await setup({ ...withFlags({ picking: true }), view: { picking: false } })).r.picking).toBe(true);
    expect((await setup(withPicking(false))).r.picking).toBe(false);
    expect((await setup(withFlags({}))).r.picking).toBe(true);
  });
  it('a click on a node flies the camera there without any setting', async () => {
    const { viz, r, c } = await setup(demoModel());
    const canvas = r.domElement;
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0 });
    const [x, y] = ndcOf(r, 'api');
    const client = { clientX: ((x + 1) / 2) * 800, clientY: ((1 - y) / 2) * 600 };
    canvas.dispatchEvent(new MouseEvent('pointerdown', client));
    canvas.dispatchEvent(new MouseEvent('click', client));
    expect(viz.selected).toBe('api');
    expect(r.picks.map((p) => p.id)).toEqual(['api']);
    c.advance(200);
    expectAt(r, 'api');
  });
  it('parses `advanced { flags ... }` and round-trips it', () => {
    expect(parse('service a\nadvanced {\n  flags picking=false\n}').advanced).toEqual({ flags: { picking: false } });
    expect(parse('advanced { flags picking }').advanced.flags).toEqual({ picking: true });
    const text = stringify(parse('service a\nadvanced {\n  flags picking=false\n}'));
    expect(text).toContain('  flags picking=false\n');
    expect(parse(text).advanced.flags).toEqual({ picking: false });
  });
  it('validates the flags and publishes them in the schema', () => {
    expect(validateModel({ nodes: [], advanced: { flags: { picking: false } } }).valid).toBe(true);
    const bad = validateModel({ nodes: [], advanced: { flags: { picking: 'no', zoom: true } } });
    expect(bad.errors.map((e) => e.path).sort()).toEqual(['advanced.flags.picking', 'advanced.flags.zoom']);
    expect(validateModel({ nodes: [], advanced: { flags: [] } }).errors[0].path).toBe('advanced.flags');
    const flags = schema.properties.advanced.properties.flags;
    expect(flags.properties.picking).toMatchObject({ type: 'boolean', default: true });
    expect(flags.additionalProperties).toBe(false);
  });
});

describe('ray picking', () => {
  it('finds nodes with real raycasts, in both cameras', async () => {
    const { r } = await setup(demoModel());
    for (const id of ['web', 'api', 'db']) expect(r.pickAt(...ndcOf(r, id))).toBe(id);
    expect(r.pickAt(0.99, 0.99)).toBeNull();
    // from the side, nodes on higher layers may hide lower ones: aim at ones in plain view
    r.setCamera('perspective');
    for (const id of ['db', 'dlq', 'api']) expect(r.pickAt(...ndcOf(r, id))).toBe(id);
  });
  it('still finds nodes that moved after a pick cached the mesh bounds', async () => {
    const { viz, r, c } = await setup(demoModel());
    // a hover while one layer is isolated caches bounds that hold that layer only
    viz.layers.isolate('data');
    expect(r.pickAt(...ndcOf(r, 'db'))).toBe('db');
    viz.layers.isolate(null);
    expect(r.pickAt(...ndcOf(r, 'web'))).toBe('web');
    // the same for a hover in the middle of a relayout transition
    await viz.relayout({ direction: 'RIGHT' });
    c.advance(16);
    r.pickAt(0, 0);
    c.advance(200);
    for (const id of ['web', 'api', 'db']) expect(r.pickAt(...ndcOf(r, id))).toBe(id);
  });
  it('an upright column picks the node it stands on', async () => {
    const { r } = await setup({ nodes: [{ id: 's', kind: 'stack', items: ['a', 'b', 'c', 'd', 'e', 'f'], orthogonal: true }], edges: [] });
    r.setCamera('perspective');
    const s = r.scene.nodeById.get('s');
    // aim at the top frame, well above the base box
    expect(r.pickAt(...ndcOf(r, 's', s.rise - 4))).toBe('s');
  });
});

describe('several vizzes on one page', () => {
  it('Escape only pops the viz picked last', async () => {
    const a = await setup(withPicking());
    const b = await setup(withPicking());
    a.viz.focus('api');
    b.viz.focus('db');
    escape();
    expect(a.r.picks).toHaveLength(1);
    expect(b.r.picks).toHaveLength(0);
    a.viz.dispose();
    b.viz.dispose();
  });
});

describe('camera pivot', () => {
  it('the overview looks at the scene origin (0, 0)', async () => {
    const { r } = await setup(demoModel());
    const origin = r._pos(0, 0, (r.scene.bounds.minZ + r.scene.bounds.maxZ) / 2);
    expect(targetOf(r).distanceTo(origin)).toBeCloseTo(0, 5);
    r.setCamera('perspective');
    expect(targetOf(r).distanceTo(origin)).toBeCloseTo(0, 5);
  });
  it('controls that load after the first fit swivel around the current target, without panning', async () => {
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    const { viz, r, c } = await setup(withPicking(), { controls: OrbitControls, camera: 'perspective' });
    // as when OrbitControls arrives from the lazy import after the scene was framed
    r.controls.target.set(0, 0, 0);
    r.controls.dispose();
    r.controls = null;
    await r._setupControls();
    expect(r.controls.target.distanceTo(targetOf(r))).toBeCloseTo(0, 5);
    expect(r.controls.enablePan).toBe(false);
    const before = r.camera.position.clone();
    r.controls.update();
    expect(r.camera.position.distanceTo(before)).toBeCloseTo(0, 3); // no jump on the first update
    // a pick moves the pivot to the node
    viz.focus('api');
    c.advance(200);
    expect(r.controls.target.distanceTo(targetOf(r))).toBeCloseTo(0, 5);
    expectAt(r, 'api');
  });
  it('pan: true opts back into panning', async () => {
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    const { r } = await setup(demoModel(), { controls: OrbitControls, pan: true });
    await Promise.resolve();
    expect(r.controls.enablePan).toBe(true);
  });
  it('the top view orbits around the vertical (+y) axis, with -z at the top of the screen', async () => {
    const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');
    const { r, c } = await setup(demoModel(), { controls: OrbitControls });
    await Promise.resolve();
    expect(r.ortho.up.toArray()).toEqual([0, 1, 0]);
    const screenUp = (cam) => cam.up.clone().applyQuaternion(cam.quaternion);
    expect(screenUp(r.ortho).z).toBeCloseTo(-1, 3);
    // an up/down drag tilts the camera down from overhead...
    const height = r.ortho.position.y - r.controls.target.y;
    // older OrbitControls (three r170) only have the underscored rotate methods
    (r.controls.rotateUp ?? r.controls._rotateUp).call(r.controls, -Math.PI / 4);
    c.advance(1000);
    const tilted = r.ortho.position.y - r.controls.target.y;
    expect(tilted).toBeLessThan(height * 0.8);
    // ...and a left/right drag swings it around the vertical, keeping its height
    (r.controls.rotateLeft ?? r.controls._rotateLeft).call(r.controls, Math.PI / 2);
    c.advance(1000);
    expect(Math.abs(r.ortho.position.y - r.controls.target.y - tilted)).toBeLessThan(tilted * 0.01);
    expect(Math.abs(r.ortho.position.x - r.controls.target.x)).toBeGreaterThan(height * 0.5);
  });
});
