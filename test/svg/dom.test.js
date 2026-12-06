// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { createSystemViz, svgRenderer, renderToString } from 'systemviz';
import { demoModel, clock } from '../helpers/fixtures.js';

async function mount(options = {}) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const viz = createSystemViz(el, { renderer: svgRenderer(options), clock: 'manual' });
  await viz.load(demoModel());
  return { el, viz, c: clock(viz), svg: () => el.querySelector('svg') };
}

describe('live SVG renderer', () => {
  it('keeps element identity on relayout and replaces wholesale when nodes change', async () => {
    const { el, viz } = await mount();
    const before = el.querySelector('.sv-node[data-id="api"]');
    await viz.relayout({ direction: 'RIGHT' });
    expect(el.querySelector('.sv-node[data-id="api"]')).toBe(before);
    viz.update({ type: 'node.add', node: { id: 'new' } });
    await viz.ready();
    expect(el.querySelector('.sv-node[data-id="api"]')).not.toBe(before);
    expect(el.querySelector('.sv-node[data-id="new"]')).toBeTruthy();
  });
  it('pools particle circles and updates heat fills', async () => {
    const { el, viz, c } = await mount();
    viz.traffic.emit([{ from: 'web', to: 'api', duration: 300 }, { from: 'web', to: 'api', duration: 300 }]);
    c.advance(32);
    expect(el.querySelectorAll('.sv-particle:not([display="none"])').length).toBe(2);
    c.advance(1100);
    expect(el.querySelectorAll('.sv-particle[display="none"]').length).toBe(2);
    const shape = el.querySelector('.sv-node[data-id="api"] .sv-shape');
    expect(shape.getAttribute('fill')).not.toBe(viz.scene.nodeById.get('api').style.color);
  });
  it('select, hover, theme and dispose', async () => {
    const { el, viz, svg } = await mount();
    const hovered = [];
    viz.on('hover', (id) => hovered.push(id));
    el.querySelector('.sv-node[data-id="db"]').dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
    expect(hovered).toEqual(['db']);
    viz.select('db');
    expect(el.querySelector('.sv-node[data-id="db"]').classList.contains('sv-selected')).toBe(true);
    await viz.setTheme('dark');
    expect(svg().getAttribute('style')).toContain(viz.theme.background);
    expect(el.querySelector('.sv-node[data-id="db"]').classList.contains('sv-selected')).toBe(true);
    expect(viz.renderer.toString()).toBe(renderToString(viz.scene, { theme: viz.theme, interactive: true, transition: 400 }));
    viz.dispose();
    expect(el.querySelector('svg')).toBeNull();
  });
  it('honours renderer options', async () => {
    const { svg } = await mount({ layerMode: 'oblique', labels: false, transition: 0, interactive: false });
    expect(svg().querySelectorAll('text').length).toBe(0);
    expect(svg().querySelector('style').textContent).toContain('transition:transform 0ms');
    expect(svg().querySelector('[tabindex]')).toBeNull();
  });
});
