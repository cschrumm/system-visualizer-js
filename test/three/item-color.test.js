// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';
import { createSystemViz, renderToString, darkTheme } from 'systemviz';
import { threeRenderer } from 'systemviz/three';
import { clock } from '../helpers/fixtures.js';
import { fakeRenderer } from '../helpers/fakes.js';

beforeAll(() => {
  // label sprites draw on a 2D canvas, which jsdom does not implement
  HTMLCanvasElement.prototype.getContext = () => ({ measureText: (s) => ({ width: s.length * 10 }), fillText() {}, fillRect() {}, beginPath() {}, rect() {}, roundRect() {}, fill() {}, font: '' });
});

const model = {
  nodes: [
    { id: 'q', kind: 'queue', items: ['a', 'b'] },
    { id: 'q.dlq', kind: 'queue', items: ['x', 'y'], style: { itemColor: '#e5484d' } },
    { id: 'other.dlq', kind: 'queue', items: ['z'], style: { itemColor: '#e5484d' } },
  ],
  edges: [],
};

async function setup() {
  const viz = createSystemViz(null, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => fakeRenderer(), camera: 'perspective' }) });
  await viz.load(structuredClone(model));
  return { viz, r: viz.renderer, c: clock(viz) };
}

/** The renderer's key for an item box (see itemKey in three/build.ts). */
const key = (node, item) => `${node}\u0000${item}`;

/** Item meshes (not leaving) by the hex color of their material. */
const meshesByColor = (r) => {
  const out = {};
  for (const m of r.itemMeshes) if (!m.leaving && !m.ghost) (out[`#${m.mesh.material.color.getHexString()}`] ??= []).push(...m.keys);
  return out;
};

describe('item colors (style itemColor)', () => {
  it('draws the items of a node with itemColor in their own color, the rest in the theme color', async () => {
    const { r } = await setup();
    const fill = `#${r.itemMaterial.color.getHexString()}`;
    const byColor = meshesByColor(r);
    expect(Object.keys(byColor).sort()).toEqual([fill, '#e5484d'].sort());
    expect(byColor[fill].length).toBe(2);
    // one material per color, shared by every node that uses it
    expect(byColor['#e5484d'].length).toBe(3);
    expect(r.itemColorMaterials.size).toBe(1);
    expect(r.itemMeshes[0].mesh.material).toBe(r.itemMaterial); // the theme's color stays first
  });

  it('keeps the cached material across redraws and frees it only with the renderer', async () => {
    const { viz, r, c } = await setup();
    const red = r.itemColorMaterials.get('#e5484d');
    let disposed = 0;
    red.addEventListener('dispose', () => disposed++);
    viz.op('q.dlq', 'enqueue', 'w');
    c.advance(16);
    c.advance(1000); // past the transition: the removed meshes are gone
    expect(r.itemColorMaterials.get('#e5484d')).toBe(red);
    expect(disposed).toBe(0);
    expect(meshesByColor(r)['#e5484d'].length).toBe(4);
    viz.dispose();
    expect(disposed).toBe(1);
  });

  it('shrinks a removed item away in its own color', async () => {
    const { viz, r, c } = await setup();
    viz.op('q.dlq', 'dequeue');
    viz.op('q', 'dequeue');
    c.advance(16);
    const leaving = r.itemMeshes.filter((m) => m.leaving);
    const colorOf = (k) => `#${leaving.find((m) => m.keys.includes(k)).mesh.material.color.getHexString()}`;
    expect(leaving.flatMap((m) => m.keys).sort()).toEqual([key('q.dlq', 'x'), key('q', 'a')].sort());
    expect(colorOf(key('q.dlq', 'x'))).toBe('#e5484d');
    expect(colorOf(key('q', 'a'))).toBe(`#${r.itemMaterial.color.getHexString()}`);
  });

  it('fills SVG items with the node item color', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(structuredClone(model));
    const svg = renderToString(viz.scene, { theme: darkTheme });
    const fills = (id) => [...svg.matchAll(new RegExp(`<g[^>]*data-id="${id.replace('.', '\\.')}"[\\s\\S]*?</g>`, 'g'))][0][0].match(/class="sv-item" [^>]*fill="([^"]+)"/g);
    expect(fills('q.dlq').every((f) => f.endsWith('fill="#e5484d"'))).toBe(true);
    expect(fills('q').every((f) => f.endsWith(`fill="${darkTheme.item.fill}"`))).toBe(true);
  });
});
