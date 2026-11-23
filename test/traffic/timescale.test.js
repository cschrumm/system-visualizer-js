import { describe, it, expect } from 'vitest';
import { createSystemViz, createTimeScale, validateModel } from 'systemviz';
import { parse, stringify } from 'systemviz/dsl';
import { demoModel, clock } from '../helpers/fixtures.js';

const RANGE = { minTravel: 350, maxTravel: 1500 };

async function setup(options = {}, edit = (m) => m) {
  const viz = createSystemViz(null, { clock: 'manual', ...options });
  await viz.load(edit(demoModel()));
  return { viz, c: clock(viz), t: viz.traffic };
}

const travelOf = (t) => t.particles.map((p) => Math.round(p.travel));

describe('time scale', () => {
  it('log: a decade of sim time is a fixed step of screen time, clamped to the domain', () => {
    const scale = createTimeScale('log', RANGE);
    expect(scale(1)).toBe(350);
    expect(scale(10_000)).toBeCloseTo(1500);
    expect(scale(0)).toBe(350);
    expect(scale(1e9)).toBeCloseTo(1500);
    const steps = [1, 10, 100, 1000, 10_000].map(scale);
    for (let i = 1; i < steps.length; i++) expect(steps[i] - steps[i - 1]).toBeCloseTo(287.5);
    expect(createTimeScale(undefined, RANGE)(100)).toBeCloseTo(scale(100));
    const narrow = createTimeScale({ mode: 'log', domain: [10, 1000] }, RANGE);
    expect([narrow(10), narrow(100), narrow(1000)].map(Math.round)).toEqual([350, 925, 1500]);
  });
  it('linear: true ratios, floored at one frame and capped only when asked', () => {
    const scale = createTimeScale({ mode: 'linear', factor: 2 }, RANGE);
    expect(scale(100)).toBe(200);
    expect(scale(5000)).toBe(10_000);
    expect(scale(1)).toBe(16);
    expect(createTimeScale('linear', RANGE)(40)).toBe(40);
    expect(createTimeScale({ mode: 'linear', max: 800 }, RANGE)(5000)).toBe(800);
  });
  it('clamp and custom functions', () => {
    const scale = createTimeScale('clamp', RANGE);
    expect([scale(5), scale(700), scale(99999)]).toEqual([350, 700, 1500]);
    expect(createTimeScale((ms) => ms * 3, RANGE)(10)).toBe(30);
  });
  it('rejects bad options', () => {
    const bad = (option, message) => expect(() => createTimeScale(option, RANGE)).toThrow(new TypeError(`traffic.timeScale: ${message}`));
    bad('fast', 'unknown mode "fast" (expected log, linear or clamp)');
    bad({}, 'unknown mode undefined (expected log, linear or clamp)');
    bad(5, 'expected "log", "linear", "clamp", an object with a mode, or a function');
    bad({ mode: 'log', domain: [0, 10] }, 'domain must satisfy 0 < min < max');
    bad({ mode: 'log', domain: [10, 10] }, 'domain must satisfy 0 < min < max');
    bad({ mode: 'log', domain: [1] }, 'domain must be a [min, max] pair of numbers');
    bad({ mode: 'linear', factor: 0 }, 'factor must be a positive number');
    bad({ mode: 'linear', max: 1 }, 'max must be a number of at least 16');
    expect(() => createSystemViz(null, { clock: 'manual', traffic: { timeScale: 'fast' } })).toThrow(/traffic\.timeScale: unknown mode/);
  });
});

describe('latency', () => {
  it('maps event durations on the log scale by default and keeps them on the particle', async () => {
    const { c, t } = await setup();
    t.emit([5, 50, 300, 2000].map((duration) => ({ from: 'web', to: 'api', duration })));
    c.advance(16);
    expect(travelOf(t)).toEqual([551, 838, 1062, 1299]);
    expect(t.particles.map((p) => p.duration)).toEqual([5, 50, 300, 2000]);
  });
  it('resolves event duration, then edge, edge style, model styles and kind', async () => {
    const viz = createSystemViz(null, { clock: 'manual', traffic: { timeScale: 'linear' } });
    viz.registry.registerEdgeKind({ kind: 'slowwrite', latency: 900 });
    await viz.load({
      nodes: ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ id })),
      edges: [
        { id: 'own', from: 'a', to: 'b', kind: 'read', latency: 100, style: { latency: 200 } },
        { id: 'styled', from: 'b', to: 'c', kind: 'read', style: { latency: 200 } },
        { id: 'byId', from: 'c', to: 'd', kind: 'read' },
        { id: 'byKind', from: 'd', to: 'e', kind: 'read' },
        { id: 'kindDef', from: 'e', to: 'f', kind: 'slowwrite' },
        { id: 'none', from: 'a', to: 'f', kind: 'call' },
      ],
      styles: { 'edge.read': { latency: 400 }, '#byId': { latency: 300, speed: 2 } },
    });
    const t = viz.traffic;
    t.emit([
      { edge: 'own', from: 'a', to: 'b', duration: 50 },
      ...['own', 'styled', 'byId', 'byKind', 'kindDef', 'none'].map((edge) => ({ edge, from: 'a', to: 'b' })),
    ]);
    clock(viz).advance(16);
    // byId: 300 ms of sim time, then the style's speed multiplier of 2
    expect(travelOf(t)).toEqual([50, 100, 200, 150, 400, 900, 700]);
    expect(t.particles.map((p) => p.duration)).toEqual([50, 100, 200, 300, 400, 900, undefined]);
  });
  it('samples a [min, max] range reproducibly for a seed', async () => {
    const run = async () => {
      const { c, t } = await setup({ traffic: { timeScale: 'linear', seed: 3 } }, (m) => {
        m.edges.find((e) => e.from === 'web' && e.to === 'api').latency = [20, 80];
        return m;
      });
      t.emit(Array.from({ length: 20 }, () => ({ from: 'web', to: 'api' })));
      c.advance(16);
      return t.particles.map((p) => p.duration);
    };
    const first = await run();
    expect(first.every((d) => d >= 20 && d <= 80)).toBe(true);
    expect(new Set(first).size).toBeGreaterThan(10);
    expect(await run()).toEqual(first);
  });
  it('rate mode particles take the edge latency', async () => {
    const { c, t } = await setup({ traffic: { mode: 'rate', timeScale: 'linear' } }, (m) => {
      m.edges.find((e) => e.from === 'web' && e.to === 'api').latency = 600;
      return m;
    });
    t.setRate('web->api', 100);
    c.advance(64);
    expect(t.particles.length).toBeGreaterThan(0);
    expect(t.particles.every((p) => p.travel === 600 && p.duration === 600)).toBe(true);
  });
  it('validates latency on edges, edge styles and model styles', () => {
    const model = (edge, styles = {}) => ({ nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b', ...edge }], styles });
    const message = 'latency must be a non-negative number or a [min, max] pair';
    for (const latency of [0, 12.5, [5, 30], [7, 7]]) expect(validateModel(model({ latency }), { strict: true }).errors).toEqual([]);
    for (const latency of [-1, '20', [30, 5], [1, 2, 3], [1], NaN]) {
      expect(validateModel(model({ latency })).errors).toEqual([{ path: 'edges[0].latency', message }]);
    }
    expect(validateModel(model({ style: { latency: -1 } }, { 'edge.read': { latency: 'slow' }, '#x': { latency: 4 } })).errors).toEqual([
      { path: 'edges[0].style.latency', message },
      { path: 'styles.edge.read.latency', message },
    ]);
  });
  it('reads and writes latency in DSL', () => {
    const text = 'service a\nservice b\ndatabase c\na -> b latency=20\nb -> c : read latency=[5, 30]\n';
    const model = parse(text, { strict: true });
    expect(model.edges.map((e) => e.latency)).toEqual([20, [5, 30]]);
    expect(parse(stringify(model)).edges.map((e) => e.latency)).toEqual([20, [5, 30]]);
  });
});
