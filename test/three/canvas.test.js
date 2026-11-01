// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createSystemViz } from 'systemviz';
import { threeRenderer } from 'systemviz/three';
import { svgRenderer } from 'systemviz/svg';
import { demoModel } from '../helpers/fixtures.js';

HTMLCanvasElement.prototype.getContext = () => ({ measureText: () => ({ width: 40 }), fillText() {}, fillRect() {}, beginPath() {}, rect() {}, fill() {}, font: '' });

/** A stand-in for WebGLRenderer that, like the real one, draws into the canvas it is given. */
function canvasRenderer(canvas) {
  const r = {
    canvas,
    renders: 0,
    disposed: false,
    sizes: [],
    domElement: canvas ?? document.createElement('canvas'),
    render() { r.renders++; },
    setSize(w, h, updateStyle) { r.sizes.push([w, h, updateStyle]); },
    setPixelRatio() {},
    dispose() { r.disposed = true; },
  };
  return r;
}

function pageCanvas() {
  const canvas = document.createElement('canvas');
  canvas.id = 'scene';
  canvas.style.width = '640px';
  const parent = document.createElement('section');
  parent.appendChild(canvas);
  document.body.appendChild(parent);
  return { canvas, parent };
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('three renderer on a caller-supplied <canvas>', () => {
  it('draws into the canvas without moving, restyling or removing it', async () => {
    const { canvas, parent } = pageCanvas();
    let gl;
    const viz = createSystemViz(canvas, { clock: 'manual', renderer: threeRenderer({ createRenderer: (c) => (gl = canvasRenderer(c)) }) });
    expect(gl.canvas).toBe(canvas);
    expect(viz.renderer.domElement).toBe(canvas);
    expect(viz.renderer.ownsCanvas).toBe(true);
    expect(canvas.style.width).toBe('640px');
    expect(canvas.childNodes.length).toBe(0);
    await viz.load(demoModel());
    viz.tick(16);
    expect(gl.renders).toBe(1);
    viz.dispose();
    expect(gl.disposed).toBe(true);
    expect(canvas.parentNode).toBe(parent);
  });

  it('sizes from the canvas width/height attributes before layout, and pins their CSS size', () => {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 200;
    // jsdom has no layout; emulate a canvas whose displayed size comes from its attributes
    Object.defineProperty(canvas, 'clientWidth', { get: () => 320 });
    Object.defineProperty(canvas, 'clientHeight', { get: () => 200 });
    let gl;
    const viz = createSystemViz(canvas, { clock: 'manual', renderer: threeRenderer({ createRenderer: (c) => (gl = canvasRenderer(c)) }) });
    expect(viz.renderer.width).toBe(320);
    expect(viz.renderer.height).toBe(200);
    expect(gl.sizes[0]).toEqual([320, 200, true]);
    viz.dispose();
  });

  it('leaves the CSS size alone for a canvas sized by CSS', () => {
    const canvas = document.createElement('canvas');
    Object.defineProperty(canvas, 'clientWidth', { get: () => 900 });
    Object.defineProperty(canvas, 'clientHeight', { get: () => 500 });
    let gl;
    const viz = createSystemViz(canvas, { clock: 'manual', renderer: threeRenderer({ createRenderer: (c) => (gl = canvasRenderer(c)) }) });
    expect(gl.sizes[0]).toEqual([900, 500, false]);
    viz.dispose();
  });

  it('wires picking to the canvas', async () => {
    const { canvas } = pageCanvas();
    const spy = vi.spyOn(canvas, 'addEventListener');
    const viz = createSystemViz(canvas, { clock: 'manual', renderer: threeRenderer({ createRenderer: canvasRenderer }) });
    expect(spy.mock.calls.map((c) => c[0])).toContain('pointerdown');
    viz.dispose();
  });

  it('warns when a custom renderer ignores the canvas', () => {
    const { canvas } = pageCanvas();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const viz = createSystemViz(canvas, { clock: 'manual', renderer: threeRenderer({ createRenderer: () => canvasRenderer(undefined) }) });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/ignored the <canvas>/));
    expect(canvas.childNodes.length).toBe(0);
    viz.dispose();
  });

  it('still mounts its own canvas into a container element', () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    let gl;
    const viz = createSystemViz(el, { clock: 'manual', renderer: threeRenderer({ createRenderer: (c) => (gl = canvasRenderer(c)) }) });
    expect(gl.canvas).toBeUndefined();
    expect(viz.renderer.ownsCanvas).toBe(false);
    expect(el.querySelector('canvas')).toBe(gl.domElement);
    viz.dispose();
    expect(el.querySelector('canvas')).toBeNull();
  });
});

describe('canvas containers without a canvas renderer', () => {
  it('createSystemViz(canvas) without a renderer explains what to pass', () => {
    const canvas = document.createElement('canvas');
    expect(() => createSystemViz(canvas, { clock: 'manual' })).toThrow(/threeRenderer\(\)/);
  });
  it('svgRenderer() refuses a canvas', () => {
    const canvas = document.createElement('canvas');
    expect(() => createSystemViz(canvas, { clock: 'manual', renderer: svgRenderer() })).toThrow(/cannot draw into a <canvas>/);
  });
});
