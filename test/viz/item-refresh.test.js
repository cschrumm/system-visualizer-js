import { describe, it, expect, vi } from 'vitest';
import { createSystemViz } from 'systemviz';
import { threeRenderer } from 'systemviz/three';
import { InstancedMesh, Matrix4, Vector3, Quaternion } from 'three';
import { clock } from '../helpers/fixtures.js';
import { fakeRenderer } from '../helpers/fakes.js';

/** An upright, unbounded queue with an explicit size: its items never change its footprint. */
const queueModel = () => ({
  nodes: [{ id: 'q', kind: 'queue', orthogonal: true, width: 96, height: 64 }, { id: 'w' }],
  edges: [
    { from: 'w', to: 'q', kind: 'publish' },
    { from: 'q', to: 'w', kind: 'consume' },
  ],
});

/** A renderer without `updateItems`: item changes fall back to one `setScene` per frame. */
function plainRenderer() {
  const r = { id: 'plain', setScene: vi.fn(), frame() {}, dispose() {} };
  return () => r;
}

async function threeSetup(model = queueModel()) {
  const viz = createSystemViz(null, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => fakeRenderer(), labels: 'none', camera: 'perspective' }) });
  await viz.load(model);
  return { viz, r: viz.renderer, c: clock(viz) };
}

describe('item changes are redrawn once per frame', () => {
  it('draws many operations in one frame with one updateItems and no full rebuild', async () => {
    const { viz, r } = await threeSetup();
    const setScene = vi.spyOn(r, 'setScene');
    const updateItems = vi.spyOn(r, 'updateItems');
    for (let i = 0; i < 50; i++) viz.op('q', 'enqueue', `m${i}`);
    for (let i = 0; i < 20; i++) viz.op('q', 'dequeue');
    // the scene model is current at once; the renderer catches up on the next frame
    expect(viz.scene.nodeById.get('q').meta).toMatchObject({ depthCount: 30, overflow: 18 });
    expect(updateItems).not.toHaveBeenCalled();
    viz.tick(16);
    await Promise.resolve();
    expect(updateItems).toHaveBeenCalledTimes(1);
    expect([...updateItems.mock.calls[0][1].nodes]).toEqual(['q']);
    expect(setScene).not.toHaveBeenCalled();
  });

  it('draws the operations fired by traffic arrivals in the same tick', async () => {
    const { viz, r, c } = await threeSetup();
    const updateItems = vi.spyOn(r, 'updateItems');
    c.advance(16);
    viz.traffic.emit(Array.from({ length: 20 }, (_, i) => ({ from: 'w', to: 'q', kind: 'publish', payload: `p${i}`, duration: 300 })));
    c.advance(16); // spawn
    updateItems.mockClear();
    c.advance(1500); // the same duration, spawned together: every particle arrives on the same tick
    expect(updateItems).toHaveBeenCalledTimes(1);
    expect(viz.graph.getNode('q').items.length).toBe(20);
  });

  it('flushes on a microtask when no frame loop runs', async () => {
    const viz = createSystemViz(null, { clock: 'manual', renderer: plainRenderer() });
    await viz.load(queueModel());
    const r = viz.renderer;
    r.setScene.mockClear();
    for (let i = 0; i < 10; i++) viz.op('q', 'enqueue', `m${i}`);
    expect(r.setScene).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(r.setScene).toHaveBeenCalledTimes(1);
    expect(r.setScene.mock.calls[0][1]).toEqual({ animate: true });
  });

  it('still relayouts when items change a node size', async () => {
    const viz = createSystemViz(null, { clock: 'manual', renderer: plainRenderer() });
    await viz.load({ nodes: [{ id: 'q', kind: 'queue' }], edges: [] }); // unbounded, sized by its items
    const before = viz.scene;
    const width = before.nodeById.get('q').width;
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) viz.op('q', 'enqueue', id);
    await viz.ready();
    expect(viz.scene).not.toBe(before);
    expect(viz.scene.nodeById.get('q').width).toBeGreaterThan(width);
    expect(viz.scene.nodeById.get('q').items.map((i) => i.id)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });

  it('re-applies item changes made while a layout was running', async () => {
    const { viz } = await threeSetup();
    viz.update({ type: 'node.add', node: { id: 'x' } }); // schedules a relayout
    viz.op('q', 'enqueue', 'late');
    await viz.ready();
    expect(viz.scene.nodeById.get('q').items.filter((i) => !i.ghost).map((i) => i.id)).toEqual(['late']);
  });

  it('keeps node meshes and disposes replaced item meshes', async () => {
    const { viz, r, c } = await threeSetup();
    const nodeMeshes = r.nodeMeshes.map((m) => m.mesh);
    const dispose = vi.spyOn(InstancedMesh.prototype, 'dispose');
    viz.op('q', 'enqueue', 'a');
    c.advance(16);
    viz.op('q', 'enqueue', 'b');
    c.advance(16);
    expect(r.nodeMeshes.map((m) => m.mesh)).toEqual(nodeMeshes);
    expect(dispose).toHaveBeenCalled();
    dispose.mockRestore();
  });

  it('lets a leaving item finish shrinking across later updates', async () => {
    const { viz, r, c } = await threeSetup();
    viz.op('q', 'enqueue', 'a');
    viz.op('q', 'enqueue', 'b');
    c.advance(600);
    viz.op('q', 'dequeue');
    c.advance(16);
    const leaving = () => r.itemMeshes.filter((m) => m.leaving);
    expect(leaving().flatMap((m) => m.keys)).toEqual(['q\u0000a']);
    viz.op('q', 'enqueue', 'c');
    c.advance(100); // another update mid-shrink
    expect(leaving().flatMap((m) => m.keys)).toEqual(['q\u0000a']);
    c.advance(400);
    expect(leaving()).toEqual([]);
  });

  it('keeps items moving into place when they change every frame', async () => {
    const { viz, r, c } = await threeSetup();
    // a busy queue: every frame restarts the item tween from where the boxes are
    for (let i = 0; i < 20; i++) {
      viz.op('q', 'enqueue', `m${i}`);
      c.advance(16);
    }
    const entry = r.itemMeshes.find((m) => !m.leaving && !m.ghost);
    const i0 = entry.keys.indexOf('q\u0000m0');
    const m = new Matrix4();
    entry.mesh.getMatrixAt(i0, m);
    const scale = new Vector3();
    m.decompose(new Vector3(), new Quaternion(), scale);
    // added 20 frames ago: it has grown to (nearly) full size instead of staying a speck
    expect(scale.y).toBeGreaterThan(entry.targets[i0].s.y * 0.8);
  });
});

