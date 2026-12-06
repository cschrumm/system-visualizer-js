import { describe, it, expect } from 'vitest';
import { createSystemViz } from 'systemviz';
import { clock } from '../helpers/fixtures.js';

const model = () => ({
  nodes: [{ id: 'a' }, { id: 'b' }, { id: 'q', kind: 'queue' }],
  edges: [
    { from: 'a', to: 'b', kind: 'call' },
    { from: 'a', to: 'q', kind: 'publish' },
    { from: 'q', to: 'b', kind: 'consume' },
  ],
});

/** Linear time scale: a particle crosses its edge in exactly `duration` ms of play time. */
async function setup(traffic = {}) {
  const viz = createSystemViz(null, { clock: 'manual', traffic: { timeScale: { mode: 'linear', factor: 1 }, ...traffic } });
  await viz.load(model());
  return { viz, t: viz.traffic, c: clock(viz) };
}

describe('live speed and pause', () => {
  it('slows particles down at speed < 1', async () => {
    const { t, c } = await setup();
    t.setSpeed(0.5);
    t.emit({ from: 'a', to: 'b', duration: 400 });
    c.advance(400); // 25 ticks of 16 ms at half speed: 200 ms of play time
    expect(t.particles[0].t).toBeCloseTo(0.5, 5);
    c.advance(384);
    expect(t.particles.length).toBe(1);
    c.advance(16); // 800 wall ms = 400 ms of play time
    expect(t.particles.length).toBe(0);
  });

  it('pause() freezes particles in live mode and play() resumes them', async () => {
    const { t, c } = await setup();
    t.emit({ from: 'a', to: 'b', duration: 400 });
    c.advance(160);
    t.pause();
    const frozen = t.particles[0].t;
    c.advance(1000);
    expect(t.particles[0].t).toBe(frozen);
    expect(t.timeline.playing).toBe(false);
    t.play();
    c.advance(240);
    expect(t.particles.length).toBe(0);
  });

  it('spawns events that arrive while paused at the start of the edge: spawn ops fire, arrive ops wait', async () => {
    const { viz, t, c } = await setup();
    viz.op('q', 'enqueue', 'm0');
    t.pause();
    t.emit([
      { from: 'a', to: 'q', kind: 'publish', payload: 'm1', duration: 100 },
      { from: 'q', to: 'b', kind: 'consume', payload: 'm0', duration: 100 },
    ]);
    c.advance(48);
    expect(t.particles.map((p) => p.t)).toEqual([0, 0]);
    expect(viz.graph.getNode('q').items).toEqual([]); // consume dequeued m0 when it spawned
    t.play();
    c.advance(112);
    expect(viz.graph.getNode('q').items).toEqual(['m1']); // publish enqueued m1 on arrival
  });

  it('rate mode stops spawning while paused and spawns twice as many at speed 2', async () => {
    const { t, c } = await setup({ mode: 'rate' });
    t.setRate('a->b', 10);
    let spawned = 0;
    t.on('spawn', () => spawned++);
    t.pause();
    c.advance(1008);
    expect(spawned).toBe(0);
    t.play();
    t.setSpeed(2);
    c.advance(1008); // 2016 ms of play time at 10/s
    expect(spawned).toBeGreaterThanOrEqual(19);
    expect(spawned).toBeLessThanOrEqual(21);
  });

  it('heat stops decaying while paused and decays with play time', async () => {
    const { t, c } = await setup();
    t.emit({ from: 'a', to: 'b', duration: 16 });
    c.advance(32);
    const heat = t.statsFor('b').heat;
    expect(heat).toBeGreaterThan(0);
    t.pause();
    c.advance(1000);
    expect(t.statsFor('b').heat).toBe(heat);
    t.play();
    t.setSpeed(2);
    c.advance(496); // 992 ms of play time
    expect(t.statsFor('b').heat).toBeCloseTo(heat * Math.exp(-0.992), 6);
  });

  it('pausing a replay freezes particles in flight too', async () => {
    const { t, c } = await setup();
    t.emit({ from: 'a', to: 'b', ts: 1, duration: 400 });
    t.replay({ from: 0 });
    c.advance(160);
    expect(t.particles.length).toBe(1);
    t.pause();
    const frozen = t.particles[0].t;
    c.advance(500);
    expect(t.particles[0].t).toBe(frozen);
  });

  it('validates the speed, and live() resets it unless told otherwise', async () => {
    const { t } = await setup();
    expect(() => t.setSpeed(-1)).toThrow(RangeError);
    expect(() => t.setSpeed(Number.NaN)).toThrow(RangeError);
    expect(() => t.setSpeed(Infinity)).toThrow(RangeError);
    expect(() => t.replay({ speed: -2 })).toThrow(RangeError);
    t.setSpeed(0);
    expect(t.timeline.speed).toBe(0);
    t.setSpeed(3);
    t.live();
    expect(t.timeline).toMatchObject({ mode: 'live', speed: 1, playing: true });
    t.live({ speed: 0.5 });
    expect(t.timeline.speed).toBe(0.5);
  });

  it('timeline.elapsed counts play time: dt × speed, stopped while paused', async () => {
    const { t, c } = await setup();
    const start = t.timeline.elapsed;
    t.setSpeed(0.25);
    c.advance(160);
    expect(t.timeline.elapsed - start).toBeCloseTo(40, 6);
    t.pause();
    c.advance(160);
    expect(t.timeline.elapsed - start).toBeCloseTo(40, 6);
    t.setSpeed(0);
    t.play();
    c.advance(160);
    expect(t.timeline.elapsed - start).toBeCloseTo(40, 6);
  });
});
