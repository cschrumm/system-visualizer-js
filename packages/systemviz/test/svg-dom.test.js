// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { createSystemViz, svgRenderer } from '../src/index.js';
import { SystemVizElement, defineElement } from '../src/element/index.js';

const model = {
  nodes: [{ id: 'a', longRunning: true }, { id: 'b', kind: 'queue', items: ['x'] }],
  edges: [{ from: 'a', to: 'b', kind: 'publish' }],
};

describe('svg renderer (DOM)', () => {
  it('mounts, updates in place and animates particles', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const viz = createSystemViz(el, { renderer: svgRenderer(), clock: 'manual' });
    await viz.load(model);
    const svg = el.querySelector('svg');
    expect(svg).toBeTruthy();
    expect(svg.querySelectorAll('.sv-node').length).toBe(2);
    viz.traffic.emit({ from: 'a', to: 'b', kind: 'publish' });
    viz.tick(16);
    viz.tick(32);
    expect(svg.querySelectorAll('.sv-particle').length).toBe(1);
    // in-place update keeps the node elements
    const before = svg.querySelector('.sv-node[data-id="a"]');
    viz.relayout({ nodeGap: 80 });
    await viz.ready();
    expect(el.querySelector('.sv-node[data-id="a"]')).toBe(before);
    svg.querySelector('.sv-node[data-id="b"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(viz.selected).toBe('b');
    viz.dispose();
    expect(el.querySelector('svg')).toBeNull();
  });
});

describe('<system-viz>', () => {
  it('registers and loads inline DSL', async () => {
    expect(defineElement()).toBe(true);
    const el = document.createElement('system-viz');
    el.textContent = 'service a\nqueue b\na -> b : publish';
    document.body.appendChild(el);
    expect(el).toBeInstanceOf(SystemVizElement);
    await el.loaded;
    expect(el.viz.scene.nodes.length).toBe(2);
    expect(el.querySelector('svg')).toBeTruthy();
    el.remove();
    expect(el.viz).toBeNull();
  });
});
