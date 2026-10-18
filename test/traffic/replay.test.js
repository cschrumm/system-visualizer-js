import { describe, it, expect } from 'vitest';
import { createSystemViz } from 'systemviz';
import { demoModel, clock } from '../helpers/fixtures.js';

async function setup() {
  const viz = createSystemViz(null, { clock: 'manual' });
  await viz.load(demoModel());
  const t = viz.traffic;
  for (let i = 1; i <= 5; i++) t.emit({ from: 'web', to: 'api', ts: i * 1000, duration: 300 });
  const c = clock(viz);
  c.advance(1000);
  return { viz, c, t };
}

describe('replay timeline', () => {
  it('exposes start/end and replays with seek, speed, pause and live', async () => {
    const { c, t } = await setup();
    expect(t.timeline).toMatchObject({ mode: 'live', start: 1000, end: 5000 });
    const spawned = [];
    t.on('spawn', (p) => spawned.push(p.event.ts));
    t.replay({ from: 2500, speed: 4 });
    c.advance(200); // 800 ms virtual -> 3000 reached
    expect(spawned).toEqual([3000]);
    t.pause();
    const frozen = t.timeline.time;
    c.advance(200);
    expect(t.timeline.time).toBe(frozen);
    expect(t.timeline.playing).toBe(false);
    t.play();
    t.setSpeed(10);
    c.advance(200); // 2000 ms virtual -> 4000 and 5000
    expect(spawned).toEqual([3000, 4000, 5000]);
    t.seek(500);
    expect(t.particles.length).toBe(0);
    c.advance(100); // 1000 ms at 10x -> 1500: event at 1000 fires
    expect(spawned[spawned.length - 1]).toBe(1000);
    t.live();
    expect(t.timeline.mode).toBe('live');
    t.emit({ from: 'web', to: 'api' });
    c.advance(16);
    expect(t.particles.length).toBe(1);
  });
  it('still applies structural events during replay and queues live events for later', async () => {
    const { viz, c, t } = await setup();
    t.replay({ from: 0, speed: 1 });
    t.emit({ type: 'node.add', node: { id: 'cache', kind: 'cache' } });
    t.emit({ from: 'web', to: 'api', ts: 99999 });
    c.advance(16);
    await viz.ready();
    expect(viz.graph.nodes.has('cache')).toBe(true);
    expect(t.log.length).toBe(6);
  });
});
