import { describe, it, expect, vi } from 'vitest';
import { createSystemViz } from 'systemviz';
import { threeRenderer, makeLabelSprite } from 'systemviz/three';
import { InstancedMesh, LineSegments, LineDashedMaterial, Object3D, Matrix4, Vector3, Quaternion } from 'three';
import { demoModel, clock } from '../helpers/fixtures.js';
import { fakeRenderer } from '../helpers/fakes.js';

async function setup(options = {}, model = demoModel()) {
  const gl = fakeRenderer();
  const viz = createSystemViz(null, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => gl, labels: 'none', ...options }) });
  await viz.load(model);
  return { viz, r: viz.renderer, gl, c: clock(viz) };
}

describe('three renderer (headless)', () => {
  it('creates one instanced mesh per shape, item meshes, pulse rings, arrows and dashed lines', async () => {
    const m = demoModel();
    m.edges.push({ from: 'web', to: 'db', kind: 'call', bidirectional: true });
    const { r } = await setup({}, m);
    expect(r.nodeMeshes.map((x) => x.mesh.userData.shape).sort()).toEqual(['bar', 'box', 'capsule', 'cylinder', 'rounded']);
    const items = r.disposables.filter((o) => o instanceof InstancedMesh && o.userData.type === 'items');
    expect(items.map((i) => i.count)).toEqual([8]); // one ghost mesh: 3 empty slots (orders) + 5 (dlq); the stack is hidden in the box
    const arrows = r.disposables.find((o) => o instanceof InstancedMesh && o.geometry === r.arrowGeometry);
    expect(arrows.count).toBe(r.scene.edges.filter((e) => e.style.arrow).length + 1);
    expect(r.disposables.some((o) => o instanceof LineSegments && o.material instanceof LineDashedMaterial)).toBe(true);
    expect(r.pulseRings.size).toBe(0); // worker is hidden inside the collapsed box
  });
  it('supports custom labels and layerPlanes:false', async () => {
    const labels = vi.fn(() => new Object3D());
    const { r } = await setup({ labels, layerPlanes: false });
    expect(labels).toHaveBeenCalledTimes(r.scene.nodes.length);
    expect(r.labelObjects.size).toBe(r.scene.nodes.length);
    expect(r.disposables.some((o) => o.userData?.type === 'layer')).toBe(false);
  });
  it('layer modes, isolation, fading and camera switching', async () => {
    const { viz, r } = await setup();
    const api = r.scene.nodeById.get('api');
    const zAt = () => r._pos(api.x, api.y, api.z).y;
    const stacked = zAt();
    viz.layers.explode(3);
    expect(zAt()).toBeCloseTo(stacked * 3, 5);
    viz.layers.collapse();
    expect(zAt()).toBe(0);
    viz.layers.stack();
    viz.layers.isolate('data');
    expect(r.layerGroups.get('services').visible).toBe(false);
    viz.layers.fade('data', 0.5);
    viz.layers.reset();
    expect([...r.layerGroups.values()].every((g) => g.visible)).toBe(true);
    r.setCamera('perspective');
    expect(r.camera).toBe(r.persp);
    r.setCamera('orthographic');
    expect(r.camera).toBe(r.ortho);
  });
  it('renders every frame, moves particles, colors selection and transitions', async () => {
    const { viz, r, c } = await setup({ transition: 100 });
    viz.traffic.emit({ from: 'web', to: 'api', duration: 300 });
    c.advance(32);
    expect(r.particles.count).toBe(1);
    viz.select('api');
    c.advance(16);
    expect(r.lastColors.get('api')).toBe(viz.theme.selection);
    viz.select(null);
    c.advance(16);
    expect(r.lastColors.get('api')).toBe(viz.scene.nodeById.get('api').style.color);
    await viz.relayout({ direction: 'RIGHT' });
    expect(r._tween).not.toBeNull();
    c.advance(200);
    expect(r._tween).toBeNull();
    const colorize = vi.fn(() => '#010203');
    viz.hooks.colorizeNode = colorize;
    c.advance(16);
    expect(colorize).toHaveBeenCalled();
  });
  it('autoFit:false skips fitting and dispose releases resources', async () => {
    const { viz, r } = await setup({ autoFit: false, maxParticles: 2 });
    const fit = vi.spyOn(r, 'fit');
    await viz.relayout({ direction: 'UP' });
    expect(fit).not.toHaveBeenCalled();
    viz.traffic.emit(Array.from({ length: 10 }, () => ({ from: 'web', to: 'api' })));
    viz.tick(16);
    expect(r.particles.count).toBeLessThanOrEqual(2);
    const geo = vi.spyOn(r.particleGeometry, 'dispose');
    viz.dispose();
    expect(geo).toHaveBeenCalled();
    expect(r.scene).toBeNull();
  });
  it('label sprites need a document', () => {
    expect(makeLabelSprite('x', { color: '#fff' })).toBeNull();
  });
});

describe('orthogonal queues, stacks and trees', () => {
  const model = () => ({
    nodes: [
      { id: 'api', kind: 'service' },
      { id: 'q', kind: 'queue', capacity: 4, items: ['a', 'b'], orthogonal: true },
      { id: 's', kind: 'stack', capacity: 4, items: ['f1', 'f2', 'f3'], orthogonal: true },
      { id: 'flat', kind: 'queue', capacity: 2, items: ['x'] },
    ],
    edges: [{ from: 'api', to: 'q', kind: 'publish' }],
  });
  const itemPositions = (r, id) => {
    const out = [];
    for (const mesh of r.disposables.filter((o) => o instanceof InstancedMesh && o.userData.type === 'items')) {
      mesh.userData.entries.forEach(({ n }, i) => {
        if (n.id !== id) return;
        const m = new Matrix4();
        mesh.getMatrixAt(i, m);
        out.push(new Vector3().setFromMatrixPosition(m));
      });
    }
    return out;
  };
  const nodeMatrix = (r, id) => {
    const { mesh, index } = r.nodeIndex.get(id);
    const m = new Matrix4();
    mesh.getMatrixAt(index, m);
    const pos = new Vector3(), q = new Quaternion(), scale = new Vector3();
    m.decompose(pos, q, scale);
    return { pos, scale };
  };

  it('stands its items upright on the base box in the perspective view', async () => {
    const { r } = await setup({ camera: 'perspective' }, model());
    const s = r.scene.nodeById.get('s');
    expect(s.orthogonal).toBe(true);
    expect(r.scene.nodeById.get('flat').orthogonal).toBe(false);
    // the base box keeps lying on the layer plane
    expect(nodeMatrix(r, 's').scale.y).toBeCloseTo(s.depth);
    // stack frames climb from the base's top face; their plane position stays at the node center
    const frames = itemPositions(r, 's');
    expect(frames).toHaveLength(3);
    const base = r._pos(s.x, s.y, s.z);
    expect(frames[0].y).toBeGreaterThan(base.y + s.depth);
    expect(frames[1].y).toBeGreaterThan(frames[0].y);
    expect(frames[2].y).toBeGreaterThan(frames[1].y);
    expect(frames.every((p) => Math.abs(p.z - base.z) < 1e-6)).toBe(true);
    // the lowest frame rests on the base (frame height 18)
    expect(frames[0].y).toBeCloseTo(base.y + s.depth + 9 + 0.5, 0);
    // queue slots form a column over the node center: the head at the bottom, the free capacity as ghosts above
    const q = r.scene.nodeById.get('q');
    const qBase = r._pos(q.x, q.y, q.z);
    const slots = itemPositions(r, 'q');
    expect(slots).toHaveLength(4);
    for (let i = 1; i < slots.length; i++) expect(slots[i].y).toBeGreaterThan(slots[i - 1].y);
    expect(slots[0].y).toBeCloseTo(qBase.y + q.depth + 7 + 0.5, 0); // slot height 14
    expect(slots.every((p) => Math.abs(p.x - qBase.x) < 1e-6 && Math.abs(p.z - qBase.z) < 1e-6)).toBe(true);
    expect(r.disposables.some((o) => o.userData.type === 'footprint')).toBe(false);
  });
  it('grows a tree upward from the base, branching above each parent', async () => {
    const { r } = await setup({ camera: 'perspective' }, { nodes: [{ id: 't', kind: 'tree', items: ['root/a/x', 'root/b'], orthogonal: true }], edges: [] });
    const t = r.scene.nodeById.get('t');
    expect(t.orthogonal).toBe(true);
    const at = Object.fromEntries(t.items.map((it, i) => [it.id, itemPositions(r, 't')[i]]));
    const top = r._pos(t.x, t.y, t.z).y + t.depth;
    expect(at.root.y).toBeCloseTo(top + 10 + 0.5, 0); // the root rests on the base (node height 20)
    expect(at['root/a'].y).toBeGreaterThan(at.root.y);
    expect(at['root/a'].y).toBeCloseTo(at['root/b'].y, 5);
    expect(at['root/a/x'].y).toBeGreaterThan(at['root/a'].y);
    expect(at['root/a'].x).not.toBeCloseTo(at['root/b'].x, 0);
    // branches: vertical and horizontal segments in the plane through the node center
    const links = r.disposables.find((o) => o.userData.type === 'tree-links');
    const pos = links.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i += 2) {
      expect(pos.getZ(i)).toBeCloseTo(r._pos(t.x, t.y, t.z).z, 5);
      expect(pos.getX(i) === pos.getX(i + 1) || pos.getY(i) === pos.getY(i + 1)).toBe(true);
    }
    expect(Math.max(...Array.from({ length: pos.count }, (_, i) => pos.getY(i)))).toBeLessThanOrEqual(top + t.rise + 1);
  });
  it('moves the remaining items when one leaves: dequeue from the bottom, pop from the top', async () => {
    const { viz, r, c } = await setup({ camera: 'perspective', transition: 400 }, model());
    const before = itemPositions(r, 'q');
    viz.op('q', 'dequeue');
    c.advance(16);
    // at the start of the transition 'b' is still where it was, one slot up
    const entries = () => r.itemMeshes.flatMap((m) => m.keys.map((k, i) => ({ k, m: m.mesh, i, leaving: m.leaving })));
    const posOf = (key) => {
      const e = entries().find((x) => x.k === key && !x.leaving);
      const m = new Matrix4();
      e.m.getMatrixAt(e.i, m);
      return new Vector3().setFromMatrixPosition(m);
    };
    expect(posOf('q\u0000b').y).toBeGreaterThan(before[0].y + 1);
    expect(entries().some((x) => x.k === 'q\u0000a' && x.leaving)).toBe(true);
    c.advance(500);
    // then it has moved down into the head slot
    expect(posOf('q\u0000b').y).toBeCloseTo(before[0].y, 3);
    const stackTop = itemPositions(r, 's').at(-1).y;
    viz.op('s', 'pop');
    c.advance(600);
    expect(viz.graph.getNode('s').items).toEqual(['f1', 'f2']);
    expect(Math.max(...itemPositions(r, 's').map((p) => p.y))).toBeLessThan(stackTop);
  });
  it('lies flat in the top view and follows camera switches', async () => {
    const { r } = await setup({ camera: 'orthographic' }, model());
    const s = r.scene.nodeById.get('s');
    expect(nodeMatrix(r, 's').scale.y).toBeCloseTo(s.depth);
    const flat = itemPositions(r, 's');
    expect(new Set(flat.map((p) => p.y.toFixed(3))).size).toBe(1);
    r.setCamera('perspective');
    expect(nodeMatrix(r, 's').scale.y).toBeCloseTo(s.depth);
    expect(new Set(itemPositions(r, 's').map((p) => p.y.toFixed(3))).size).toBe(3);
    r.setCamera('orthographic');
    expect(new Set(itemPositions(r, 's').map((p) => p.y.toFixed(3))).size).toBe(1);
  });
  it('applies through styles', async () => {
    const m = model();
    for (const n of m.nodes) delete n.orthogonal;
    m.styles = { stack: { orthogonal: true } };
    const { r } = await setup({ camera: 'perspective' }, m);
    expect(r.scene.nodeById.get('s').orthogonal).toBe(true);
    expect(r.scene.nodeById.get('q').orthogonal).toBe(false);
  });
});

describe('camera stability', () => {
  const view = (r) => ({ pos: r.camera.position.clone(), target: r._camTarget.clone(), zoom: r.camera.zoom });
  const same = (a, b) => {
    expect(a.pos.distanceTo(b.pos)).toBeCloseTo(0, 3);
    expect(a.target.distanceTo(b.target)).toBeCloseTo(0, 3);
    expect(a.zoom).toBeCloseTo(b.zoom, 5);
  };
  /** what OrbitControls does when the user drags: move the camera, then report 'start' */
  const userMoves = (r, dx = 120) => {
    r._userMoved = true;
    r.camera.position.x += dx;
    r._camTarget.x += dx;
  };

  it('keeps a user-moved view through relayouts, layer changes and resizes', async () => {
    const { viz, r } = await setup({ camera: 'perspective' });
    userMoves(r);
    const before = view(r);
    await viz.relayout({ direction: 'RIGHT' });
    same(view(r), before);
    viz.layers.explode(2);
    same(view(r), before);
    r.ctx.container = { clientWidth: 1200, clientHeight: 500 };
    r.resize();
    same(view(r), before);
    // the top view keeps its vertical extent and follows the new aspect
    expect((r.ortho.right - r.ortho.left) / (r.ortho.top - r.ortho.bottom)).toBeCloseTo(1200 / 500, 5);
  });
  it('refits on resize until the user moves the camera, and fit() resets', async () => {
    const { r } = await setup();
    const fit = vi.spyOn(r, 'fit');
    r.ctx.container = { clientWidth: 900, clientHeight: 400 };
    r.resize();
    expect(fit).toHaveBeenCalledTimes(1);
    userMoves(r);
    r.ctx.container = { clientWidth: 700, clientHeight: 400 };
    r.resize();
    expect(fit).toHaveBeenCalledTimes(1);
    r.fit();
    expect(r._userMoved).toBe(false);
  });
  it('each camera keeps its own view across switches', async () => {
    const { r } = await setup({ camera: 'orthographic' });
    userMoves(r, 50);
    const top = view(r);
    r.setCamera('perspective');
    userMoves(r, -80);
    const persp = view(r);
    r.setCamera('orthographic');
    same(view(r), top);
    r.setCamera('perspective');
    same(view(r), persp);
  });
  it('a focused node that stays put does not move the camera on updates', async () => {
    const { viz, r, c } = await setup({ camera: 'perspective', transition: 100 });
    viz.focus('api');
    c.advance(200);
    userMoves(r, 30); // orbit away from the focus distance
    const before = view(r);
    viz.op('orders', 'enqueue', 'x'); // live item updates redraw the items
    c.advance(200);
    same(view(r), before);
    // when the node moves, the camera shifts with it and keeps its offset
    await viz.relayout({ direction: 'RIGHT' });
    c.advance(200);
    const api = r.scene.nodeById.get('api');
    const offset = before.pos.clone().sub(before.target);
    expect(r.camera.position.clone().sub(r._camTarget).distanceTo(offset)).toBeCloseTo(0, 3);
    expect(r.picks.at(-1).world.distanceTo(r._pos(api.x, api.y, api.z))).toBeCloseTo(0, 3);
  });
});
