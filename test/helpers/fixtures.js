import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';

/** Small three-layer model with a collapsed box, used across the root tests. */
export const demoModel = () => ({
  layers: [{ id: 'edge', z: 0 }, { id: 'services', z: 1 }, { id: 'data', z: 2 }],
  nodes: [
    { id: 'web', kind: 'client', layer: 'edge' },
    { id: 'api', kind: 'service', layer: 'services', label: 'Orders API' },
    { id: 'orders', kind: 'queue', layer: 'services', capacity: 3, deadLetter: 'dlq' },
    { id: 'dlq', kind: 'queue', layer: 'services', capacity: 5 },
    { id: 'worker', kind: 'service', layer: 'services', longRunning: true },
    { id: 'frames', kind: 'stack', layer: 'services', capacity: 4 },
    { id: 'events', kind: 'topic', layer: 'services' },
    { id: 'mailer', kind: 'service', layer: 'services' },
    { id: 'db', kind: 'database', layer: 'data' },
  ],
  edges: [
    { from: 'web', to: 'api', kind: 'call' },
    { from: 'api', to: 'orders', kind: 'publish' },
    { from: 'orders', to: 'worker', kind: 'consume' },
    { from: 'orders', to: 'dlq', kind: 'enqueue' },
    { from: 'worker', to: 'frames', kind: 'push' },
    { from: 'frames', to: 'worker', kind: 'pop' },
    { from: 'worker', to: 'events', kind: 'publish' },
    { from: 'events', to: 'mailer', kind: 'consume' },
    { from: 'worker', to: 'db', kind: 'write' },
    { from: 'worker', to: 'worker', kind: 'retry' },
  ],
  groups: [{ id: 'fulfillment', kind: 'box', collapsed: true, children: ['worker', 'frames'] }, { id: 'intake', label: 'Intake', children: ['api', 'orders', 'dlq'], layout: { direction: 'RIGHT' } }],
});

/** Manual-clock stepper: advances a viz in 16 ms ticks. */
export function clock(viz) {
  let now = 0;
  return {
    advance(ms) {
      const steps = Math.ceil(ms / 16);
      for (let i = 0; i < steps; i++) {
        now += 16;
        viz.tick(now);
      }
      return now;
    },
    get now() {
      return now;
    },
  };
}

export function rectsOverlap(a, b, eps = 1e-6) {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 - eps && Math.abs(a.y - b.y) < (a.height + b.height) / 2 - eps;
}

export function assertNoOverlaps(rects) {
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      expect(rectsOverlap(rects[i], rects[j]), `${rects[i].id ?? i} overlaps ${rects[j].id ?? j}`).toBe(false);
    }
  }
}

export function assertAxisAligned(points) {
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    const moved = ['x', 'y', 'z'].filter((k) => Math.abs((a[k] ?? 0) - (b[k] ?? 0)) > 1e-6);
    expect(moved.length, `segment ${i} moves along ${moved.join(',')}`).toBeLessThanOrEqual(1);
  }
}

export function loadExampleScene() {
  const path = fileURLToPath(new URL('../../examples/fastapi-site/app/scene.json', import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** The Blazor example's payments pipeline scene (with its `x-pipeline` wiring block). */
export function loadAdvancedScene() {
  const path = fileURLToPath(new URL('../../examples/advancedsample/src/AdvancedSample/Data/pipeline.json', import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * Structural events that add one worker instance to a stage of the advanced
 * example, built from its `x-pipeline` block the way the simulation does.
 */
export function instanceEvents(scene, stageId, ordinal, color = '#94a3b8') {
  const wiring = scene['x-pipeline'];
  const stage = wiring.stages.find((s) => s.id === stageId);
  const it = wiring.instance;
  const id = `${stage.prefix}-${ordinal}`;
  const events = [
    { type: 'node.add', node: { id, kind: it.kind, label: id, layer: 'ground', parent: stage.pool, width: it.width, height: it.height, depth: it.depth, ports: it.ports, style: { color } } },
    { type: 'edge.add', edge: { id: `${stage.input}->${id}`, from: stage.input, to: id, kind: 'consume', fromPort: wiring.queuePorts.out, toPort: 'in' } },
    { type: 'edge.add', edge: { id: `${id}->${stage.dependency}`, from: id, to: stage.dependency, kind: stage.dependencyKind, ...(stage.dependencyPort ? { toPort: stage.dependencyPort } : {}) } },
    { type: 'edge.add', edge: { id: `${id}->${wiring.dlq.node}`, from: id, to: wiring.dlq.node, kind: 'enqueue', fromPort: 'dlq', toPort: stage.dlqPort } },
    { type: 'edge.add', edge: { id: `${id}->${id}`, from: id, to: id, kind: 'retry' } },
  ];
  if (stage.output) events.splice(3, 0, { type: 'edge.add', edge: { id: `${id}->${stage.output}`, from: id, to: stage.output, kind: 'publish', fromPort: 'out', toPort: wiring.queuePorts.in } });
  return events;
}
