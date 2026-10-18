// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { SystemVizElement, defineElement } from 'systemviz/element';
import { FakeEventSource, fakeFetch, reset } from '../helpers/fakes.js';

defineElement();

afterEach(() => {
  reset();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

function mount(attrs = {}, text = '') {
  const el = document.createElement('system-viz');
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.textContent = text;
  document.body.appendChild(el);
  return el;
}

describe('<system-viz>', () => {
  it('registers once and loads inline DSL with layout shorthand', async () => {
    expect(defineElement()).toBe(true);
    expect(defineElement('x-viz')).toBe(false); // a class can only be registered under one tag
    const el = mount({ layout: 'engine=grid dir=RIGHT', theme: 'dark' }, 'service a\nqueue b\na -> b : publish');
    await el.loaded;
    expect(el).toBeInstanceOf(SystemVizElement);
    expect(el.viz.layoutOptions).toEqual({ engine: 'grid', dir: 'RIGHT' });
    expect(el.viz.theme.id).toBe('dark');
    expect(el.viz.scene.nodes.length).toBe(2);
    expect(el.querySelector('svg')).toBeTruthy();
  });
  it('fetches src as JSON or DSL and connects a stream', async () => {
    vi.stubGlobal('fetch', fakeFetch(async (url) => (url.endsWith('.json') ? { nodes: [{ id: 'j' }] } : 'service d')));
    vi.stubGlobal('EventSource', FakeEventSource);
    const el = mount({ src: '/model.json', stream: '/events', layout: '{"engine":"grid"}' });
    await el.loaded;
    expect(el.viz.scene.nodes.map((n) => n.id)).toEqual(['j']);
    expect(FakeEventSource.instances.length).toBe(1);
    FakeEventSource.instances[0].message({ type: 'node.add', node: { id: 'k' } });
    await el.viz.ready();
    expect(el.viz.graph.nodes.has('k')).toBe(true);
    el.setAttribute('src', '/model.dsl');
    await el.loaded;
    expect(el.viz.scene.nodes.map((n) => n.id)).toEqual(['d']);
    expect(FakeEventSource.instances[0].closed).toBe(true);
    expect(FakeEventSource.instances.length).toBe(2);
    el.setAttribute('stream', '/other');
    expect(FakeEventSource.instances[1].closed).toBe(true);
    expect(FakeEventSource.instances[2].url).toBe('/other');
  });
  it('bubbles ready, layout and select events and supports load()', async () => {
    const el = mount({}, 'service a');
    const seen = [];
    for (const ev of ['ready', 'layout', 'select']) document.addEventListener(ev, (e) => seen.push(e.type));
    await el.loaded;
    el.viz.select('a');
    await el.load('service z\nservice y');
    expect(el.viz.scene.nodes.length).toBe(2);
    expect(seen).toEqual(expect.arrayContaining(['ready', 'layout', 'select']));
    el.remove();
    expect(el.viz).toBeNull();
  });
  it('changes theme live', async () => {
    const el = mount({}, 'service a');
    await el.loaded;
    el.setAttribute('theme', 'dark');
    await el.viz.ready();
    expect(el.viz.theme.id).toBe('dark');
  });
});
