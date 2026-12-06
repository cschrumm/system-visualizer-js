// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';
import { createSystemViz } from 'systemviz';
import { threeRenderer } from 'systemviz/three';
import { clock } from '../helpers/fixtures.js';
import { fakeRenderer } from '../helpers/fakes.js';

beforeAll(() => {
  // label sprites draw on a 2D canvas, which jsdom does not implement
  HTMLCanvasElement.prototype.getContext = () => ({ measureText: (s) => ({ width: s.length * 10 }), fillText() {}, fillRect() {}, beginPath() {}, rect() {}, roundRect() {}, fill() {}, font: '' });
});

async function setup(options = {}, node = { orthogonal: true, width: 120, height: 92 }) {
  const viz = createSystemViz(null, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => fakeRenderer(), camera: 'perspective', ...options }) });
  await viz.load({ nodes: [{ id: 'q', kind: 'queue', ...node }], edges: [] });
  return { viz, r: viz.renderer, c: clock(viz) };
}

const fill = (viz, n) => {
  for (let i = 0; i < n; i++) viz.op('q', 'enqueue', `m${i}`);
};

describe('"+n" overflow badges in 3D', () => {
  it('stands on top of an upright column holding more than it draws', async () => {
    const { viz, r, c } = await setup();
    fill(viz, 15);
    c.advance(16);
    const badge = r.badges.get('q');
    expect(badge.userData).toMatchObject({ type: 'overflow', id: 'q', text: '+3' });
    const n = r.scene.nodeById.get('q');
    const top = r._pos(n.x, n.y, n.z).y + n.depth + n.rise;
    expect(badge.position.y).toBeGreaterThan(top);
    expect(r.disposables).toContain(badge);
  });

  it('follows the count, is reused while it is unchanged and goes once the queue fits again', async () => {
    const { viz, r, c } = await setup();
    fill(viz, 14);
    c.advance(16);
    const two = r.badges.get('q');
    expect(two.userData.text).toBe('+2');
    viz.op('q', 'enqueue', 'x');
    c.advance(16);
    const three = r.badges.get('q');
    expect(three.userData.text).toBe('+3');
    expect(r.disposables).not.toContain(two);
    viz.update({ type: 'node.update', id: 'q', patch: { items: [...viz.graph.getNode('q').items] } }); // same count
    c.advance(16);
    expect(r.badges.get('q')).toBe(three);
    for (let i = 0; i < 3; i++) viz.op('q', 'dequeue');
    c.advance(16);
    expect(r.badges.has('q')).toBe(false);
    expect(r.disposables).not.toContain(three);
  });

  it('sits on the base of flat nodes in the top view', async () => {
    const { viz, r, c } = await setup({ camera: 'orthographic' });
    fill(viz, 13);
    c.advance(16);
    const n = r.scene.nodeById.get('q');
    const badge = r.badges.get('q');
    expect(badge.userData.text).toBe('+1');
    expect(badge.userData.base.x).toBeGreaterThan(n.x);
    expect(badge.userData.base.x).toBeLessThanOrEqual(n.x + n.width / 2);
  });

  it('is not drawn with labels off', async () => {
    const { viz, r, c } = await setup({ labels: 'none' });
    fill(viz, 20);
    c.advance(16);
    expect(r.badges.size).toBe(0);
  });
});
