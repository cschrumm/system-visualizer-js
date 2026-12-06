import { describe, it, expect } from 'vitest';
import { createSystemViz, lightTheme } from 'systemviz';
import { demoModel, clock } from '../helpers/fixtures.js';

async function setup(options = {}) {
  const viz = createSystemViz(null, { clock: 'manual', ...options });
  await viz.load(demoModel());
  return { viz, c: clock(viz), t: viz.traffic };
}

describe('traffic engine', () => {
  it('uses explicit edge ids and reverses travel on bidirectional and reply traversals', async () => {
    const { viz, c, t } = await setup();
    viz.update((g) => g.updateEdge('web->api', { bidirectional: true }));
    await viz.ready();
    t.emit([{ from: 'api', to: 'web', kind: 'call' }, { edge: 'worker->db', from: 'x', to: 'y' }, { from: 'api', to: 'web', kind: 'reply' }]);
    c.advance(16);
    expect(t.particles.map((p) => [p.edge, p.reverse])).toEqual([['web->api', true], ['worker->db', false], ['web->api', true]]);
    const p = t.particles[0];
    const edge = viz.scene.edgeById.get('web->api');
    const end = edge.points[edge.points.length - 1];
    expect(Math.hypot(p.pos.x - end.x, p.pos.y - end.y)).toBeLessThan(30);
  });
  it('clamps travel time, applies style speed, color overrides and size scaling', async () => {
    const { c, t } = await setup({ traffic: { timeScale: 'clamp', minTravel: 200, maxTravel: 1000, defaultTravel: 500 } });
    t.emit([
      { from: 'web', to: 'api', duration: 5 },
      { from: 'web', to: 'api', duration: 99999 },
      { from: 'web', to: 'api' },
      { from: 'web', to: 'api', color: '#123456', size: 1_000_000 },
      { from: 'api', to: 'orders', kind: 'publish', duration: 500 },
    ]);
    c.advance(16);
    const travel = t.particles.map((p) => Math.round(p.travel));
    expect(travel.slice(0, 3)).toEqual([200, 1000, 500]);
    expect(t.particles[3].color).toBe('#123456');
    expect(t.particles[3].size).toBeGreaterThan(t.particles[2].size);
    expect(t.particles[4].travel).toBe(500 / 1); // publish speed multiplier is 1
  });
  it('rate mode spawns immediately-heating events and caps particles', async () => {
    const { c, t } = await setup({ traffic: { mode: 'rate', maxParticles: 5 } });
    t.setRate('web->api', 500);
    c.advance(200);
    expect(t.particles.length).toBe(5);
    t.emit({ from: 'api', to: 'orders', kind: 'publish', payload: 'x' });
    c.advance(16);
    expect(t.nodeStats.get('orders').count).toBe(1);
  });
  it('tracks in-flight counts and heat decay', async () => {
    const { c, t } = await setup({ traffic: { heatDecay: 4, defaultTravel: 300 } });
    t.emit({ from: 'web', to: 'api' });
    c.advance(16);
    expect(t.nodeStats.get('web').inflight).toBe(1);
    c.advance(400);
    expect(t.nodeStats.get('web').inflight).toBe(0);
    const h1 = t.nodeStats.get('api').heat;
    c.advance(500);
    expect(t.nodeStats.get('api').heat).toBeLessThan(h1 * 0.3);
  });
  it('heats the collapsed box for traffic into hidden nodes', async () => {
    const { c, t } = await setup();
    t.emit({ from: 'orders', to: 'worker', kind: 'consume' });
    c.advance(900);
    expect(t.nodeStats.get('fulfillment').count).toBe(1);
    expect(t.nodeStats.has('worker')).toBe(false);
  });
  it('emits spawn, arrive, traversal, frame and mode events', async () => {
    const { c, t } = await setup({ traffic: { autoThreshold: 10 } });
    const seen = [];
    for (const ev of ['spawn', 'arrive', 'traversal', 'mode']) t.on(ev, () => seen.push(ev));
    const off = t.on('frame', () => seen.push('frame'));
    t.emit({ from: 'web', to: 'api', duration: 300 });
    c.advance(16);
    off();
    c.advance(1100);
    expect(seen).toEqual(['traversal', 'spawn', 'frame', 'arrive']);
    t.emit(Array.from({ length: 50 }, () => ({ from: 'web', to: 'api' })));
    c.advance(16);
    // the mode switch is decided at the start of the tick, before the queued traversals are processed
    expect(seen[4]).toBe('mode');
    expect(seen.filter((x) => x === 'traversal').length).toBe(51);
    expect(t.mode).toBe('rate');
  });
  it('ignores garbage, trims the log and exposes state()', async () => {
    const { c, t } = await setup({ traffic: { logSize: 3 } });
    t.emit([null, 'x', { from: 'web', to: 'api' }, { from: 'web', to: 'api' }, { from: 'web', to: 'api' }, { from: 'web', to: 'api' }]);
    expect(t.log.length).toBe(3);
    const s = c.advance(16) && t.state();
    expect(Object.keys(s).sort()).toEqual(['dt', 'edgeStats', 'eventsPerSecond', 'mode', 'nodeStats', 'now', 'particles', 'timeline']);
    expect(t.statsFor('web').count).toBe(4);
  });
  it('setMode and setRate switch modes explicitly', async () => {
    const { t } = await setup();
    t.setMode('rate');
    expect(t.mode).toBe('rate');
    t.setMode('event');
    expect(t.mode).toBe('event');
    t.setMode('auto');
    t.setRate('web->api', 3);
    expect(t.mode).toBe('rate');
  });
  it('default colorization warms and reddens nodes', async () => {
    const { viz, c, t } = await setup();
    const { defaultColorizeNode } = await import('systemviz');
    const node = viz.scene.nodeById.get('api');
    expect(defaultColorizeNode(node, undefined, lightTheme)).toBe(node.style.color);
    t.emit([{ from: 'web', to: 'api', status: 'error' }, { from: 'web', to: 'api' }]);
    c.advance(900);
    const color = defaultColorizeNode(node, t.statsFor('api'), lightTheme);
    expect(color).not.toBe(node.style.color);
  });
});
