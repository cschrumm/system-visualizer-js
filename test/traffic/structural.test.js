import { describe, it, expect } from 'vitest';
import { createSystemViz } from 'systemviz';
import { demoModel, clock } from '../helpers/fixtures.js';

describe('structural events on the traffic channel', () => {
  it('adds nodes into collapsed groups and removes nodes with their edges', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    const c = clock(viz);
    await viz.load(demoModel());
    viz.traffic.emit([{ type: 'node.add', node: { id: 'worker2', parent: 'fulfillment' } }, { type: 'edge.add', edge: { from: 'orders', to: 'worker2', kind: 'consume' } }]);
    c.advance(16);
    await viz.ready();
    expect(viz.scene.nodeById.has('worker2')).toBe(false);
    expect(viz.scene.edgeById.get('orders->worker2')).toMatchObject({ from: 'orders', to: 'fulfillment', modelTo: 'worker2' }); // lifted onto the box
    expect(viz.scene.edges.filter((e) => e.from === 'orders' && e.to === 'fulfillment').length).toBe(2);
    viz.traffic.emit({ type: 'group.expand', id: 'fulfillment' });
    c.advance(16);
    await viz.ready();
    expect(viz.scene.nodeById.has('worker2')).toBe(true);
    viz.traffic.emit({ type: 'node.remove', id: 'worker2' });
    c.advance(16);
    await viz.ready();
    expect(viz.graph.edges.has('orders->worker2')).toBe(false);
  });
  it('surfaces invalid structural events as errors instead of throwing', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    const c = clock(viz);
    await viz.load(demoModel());
    const errors = [];
    viz.on('error', (e) => errors.push(e.message));
    viz.traffic.emit({ type: 'node.add', node: { id: 'api' } });
    viz.traffic.emit({ type: 'primitive.op', id: 'api', op: 'push' });
    expect(() => c.advance(16)).not.toThrow();
    expect(errors.length).toBe(2);
    expect(errors[0]).toMatch(/already exists/);
  });
  it('autoEdges creates missing edges and routes the next traversal', async () => {
    const viz = createSystemViz(null, { clock: 'manual', traffic: { autoEdges: true } });
    const c = clock(viz);
    await viz.load(demoModel());
    viz.traffic.emit({ from: 'mailer', to: 'db', kind: 'write' });
    c.advance(16);
    await viz.ready();
    expect(viz.scene.edgeById.get('mailer->db').kind).toBe('write');
    viz.traffic.emit({ from: 'mailer', to: 'db', kind: 'write' });
    c.advance(16);
    expect(viz.traffic.particles.map((p) => p.edge)).toEqual(['mailer->db']);
  });
  it('model.replace through the channel reloads everything', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    const c = clock(viz);
    await viz.load(demoModel());
    viz.traffic.emit({ type: 'model.replace', model: { nodes: [{ id: 'solo' }] } });
    c.advance(16);
    await viz.ready();
    expect(viz.scene.nodes.map((n) => n.id)).toEqual(['solo']);
  });
});
