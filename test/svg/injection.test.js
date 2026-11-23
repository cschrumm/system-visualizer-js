// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { createSystemViz, svgRenderer, renderToString, lightTheme } from 'systemviz';

const BREAKOUT = 'red"/><image href="x" onerror="alert(1)"/><path d="';
const HANDLER = 'blue" onmouseover="alert(1)';

/** A model whose style values try to break out of the attributes they are written into. */
const hostile = () => ({
  layers: [{ id: 'l1' }],
  nodes: [
    { id: 'a', layer: 'l1', style: { color: BREAKOUT, stroke: HANDLER, opacity: HANDLER } },
    { id: 'b', layer: 'l1', longRunning: true, style: { color: HANDLER } },
  ],
  groups: [{ id: 'g', children: ['a'], style: { color: BREAKOUT, opacity: HANDLER } }],
  edges: [{ from: 'a', to: 'b', style: { color: HANDLER, opacity: BREAKOUT, width: HANDLER } }],
  styles: { service: { stroke: BREAKOUT } },
});

/** Every element and attribute name in a parsed SVG tree. */
function inventory(root) {
  const tags = new Set();
  const attrs = new Set();
  for (const el of [root, ...root.querySelectorAll('*')]) {
    tags.add(el.tagName.toLowerCase());
    for (const a of el.attributes) attrs.add(a.name.toLowerCase());
  }
  return { tags, attrs };
}

function expectInert(root) {
  const { tags, attrs } = inventory(root);
  expect(tags.has('image')).toBe(false);
  expect(tags.has('script')).toBe(false);
  expect(tags.has('foreignobject')).toBe(false);
  expect([...attrs].filter((a) => a.startsWith('on'))).toEqual([]);
}

describe('SVG output with hostile style values', () => {
  it('renderToString keeps style values inside their attributes', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(hostile());
    const svg = renderToString(viz.scene, { theme: lightTheme });
    expect(svg).not.toContain('<image');
    expect(svg).not.toContain('" onmouseover="');
    expect(svg).toContain('fill="red&quot;/&gt;&lt;image');
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expectInert(doc.documentElement);
    expect(doc.querySelector('.sv-node[data-id="a"] .sv-shape').getAttribute('fill')).toBe(BREAKOUT);
  });
  it('the live renderer does not create elements or handlers from style values', async () => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const viz = createSystemViz(el, { renderer: svgRenderer(), clock: 'manual' });
    await viz.load(hostile());
    viz.tick(16);
    expectInert(el.querySelector('svg'));
    expect(el.querySelector('.sv-edge path').getAttribute('stroke')).toBe(HANDLER);
    // the wholesale replacement path
    viz.update({ type: 'node.add', node: { id: 'c', style: { color: BREAKOUT } } });
    await viz.ready();
    viz.tick(32);
    expectInert(el.querySelector('svg'));
  });
  it('theme and option values are escaped too', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(hostile());
    const theme = { ...lightTheme, background: 'white"><image href="x" onerror="alert(1)"/>', muted: HANDLER, edge: { ...lightTheme.edge, color: BREAKOUT } };
    const svg = renderToString(viz.scene, { theme, title: '</title><image href="x"/>' });
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expectInert(doc.documentElement);
  });
});
