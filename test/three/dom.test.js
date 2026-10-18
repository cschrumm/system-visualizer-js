// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { createSystemViz } from 'systemviz';
import { threeRenderer, makeLabelSprite } from 'systemviz/three';
import { demoModel } from '../helpers/fixtures.js';
import { fakeRenderer } from '../helpers/fakes.js';

describe('three renderer in a DOM container', () => {
  it('mounts a canvas, builds label sprites and removes the canvas on dispose', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const gl = fakeRenderer();
    HTMLCanvasElement.prototype.getContext = () => ({ measureText: () => ({ width: 40 }), fillText() {}, fillRect() {}, beginPath() {}, rect() {}, fill() {}, font: '' });
    const viz = createSystemViz(el, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => gl }) });
    await viz.load(demoModel());
    expect(el.querySelector('canvas')).toBe(gl.domElement);
    expect(viz.renderer.labelObjects.size).toBeGreaterThan(0);
    viz.tick(16);
    expect(gl.renders).toBe(1);
    expect(makeLabelSprite('hello', { color: '#000', background: '#fff' })).toBeTruthy();
    viz.dispose();
    expect(gl.disposed).toBe(true);
    expect(el.querySelector('canvas')).toBeNull();
  });
});
