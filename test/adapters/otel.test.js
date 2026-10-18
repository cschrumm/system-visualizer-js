import { describe, it, expect } from 'vitest';
import { spansToTraversals, flattenSpans, otelSource, modelFromSpans } from '@systemviz/adapter-otel';
import { createSystemViz, functionSource } from 'systemviz';
import { demoModel, clock } from '../helpers/fixtures.js';

const ms = (n) => String(BigInt(n) * 1000000n);

describe('@systemviz/adapter-otel (public API)', () => {
  it('decodes every OTLP value type and legacy keys', () => {
    const spans = flattenSpans({ resourceSpans: [{ resource: { attributes: [{ key: 'service.name', value: { stringValue: 'svc' } }] }, instrumentationLibrarySpans: [{ spans: [{ name: 'n', kind: 'SPAN_KIND_CLIENT', startTimeUnixNano: ms(5), endTimeUnixNano: ms(7), attributes: [
      { key: 'i', value: { intValue: '3' } }, { key: 'd', value: { doubleValue: 1.5 } }, { key: 'b', value: { boolValue: true } }, { key: 'a', value: { arrayValue: { values: [{ stringValue: 'x' }] } } }, { key: 'k', value: { kvlistValue: { values: [{ key: 'n', value: { intValue: '1' } }] } } }] }] }] }] });
    expect(spans[0]).toMatchObject({ kind: 'CLIENT', start: 5, end: 7, attributes: { i: 3, d: 1.5, b: true, a: ['x'], k: { n: 1 } }, resource: { 'service.name': 'svc' } });
    expect(flattenSpans({ spans: [{ name: 'x', kind: 3 }], resource: { 'service.name': 's' } })[0].resource['service.name']).toBe('s');
  });
  it('correlates consumers by parent, links or trace, maps errors and peers', () => {
    const spans = [
      { traceId: 't', spanId: 'p1', name: 'pub', kind: 'PRODUCER', start: 10, end: 20, attributes: { 'messaging.destination.name': 'q' }, resource: { 'service.name': 'api' } },
      { traceId: 't', spanId: 'c1', parentSpanId: 'p1', name: 'proc', kind: 'CONSUMER', start: 50, end: 60, attributes: { 'messaging.destination.name': 'q' }, resource: { 'service.name': 'worker' } },
      { traceId: 't', spanId: 'c2', name: 'proc', kind: 'CONSUMER', start: 80, end: 90, attributes: { 'messaging.destination.name': 'q' }, resource: { 'service.name': 'worker' } },
      { traceId: 't', spanId: 'x', name: 'call', kind: 'CLIENT', start: 1, end: 2, attributes: { 'net.peer.name': 'db', error: true }, resource: { 'service.name': 'api' } },
      { traceId: 't', spanId: 'y', name: 'rpc', kind: 'CLIENT', start: 1, end: 2, attributes: { 'rpc.service': 'api' }, resource: { 'service.name': 'api' } },
      { traceId: 't', spanId: 'srv', name: 'GET', kind: 'SERVER', start: 3, end: 4, attributes: { 'http.client_ip': 'web' }, resource: { 'service.name': 'api' } },
      { traceId: 't', spanId: 'int', name: 'internal', kind: 'INTERNAL', start: 3, end: 4, attributes: {}, resource: { 'service.name': 'api' } },
    ];
    const t = spansToTraversals(spans, { includeInternal: true });
    expect(t.map((x) => `${x.from}>${x.to}:${x.kind}:${x.status}`)).toEqual(['api>db:call:error', 'web>api:call:ok', 'api>api:call:ok', 'api>q:publish:ok', 'q>worker:consume:ok', 'q>worker:consume:ok']);
    expect(t[4].attrs.queueDwell).toBe(30);
    expect(t[5].attrs.queueDwell).toBe(60);
    expect(t[4].attrs.producerSpanId).toBe('p1');
  });
  it('feeds a visualization end to end', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    const c = clock(viz);
    await viz.load(demoModel());
    const payload = {
      resourceSpans: [
        { resource: { attributes: [{ key: 'service.name', value: { stringValue: 'api' } }] }, scopeSpans: [{ spans: [{ traceId: 't', spanId: 'p', name: 'publish', kind: 4, startTimeUnixNano: ms(1000), endTimeUnixNano: ms(1010), attributes: [{ key: 'messaging.destination.name', value: { stringValue: 'orders' } }, { key: 'messaging.message.id', value: { stringValue: 'm1' } }] }] }] },
        { resource: { attributes: [{ key: 'service.name', value: { stringValue: 'worker' } }] }, scopeSpans: [{ spans: [{ traceId: 't', spanId: 'c', name: 'process', kind: 5, startTimeUnixNano: ms(1500), endTimeUnixNano: ms(1600), attributes: [{ key: 'messaging.destination.name', value: { stringValue: 'orders' } }], links: [{ traceId: 't', spanId: 'p' }] }] }] },
      ],
    };
    const got = [];
    viz.connect(otelSource(functionSource((sink) => { sink.emit(payload); sink.update({ type: 'node.add', node: { id: 'extra' } }); }), {}));
    viz.on('traversal', (e) => got.push(e.kind));
    c.advance(16);
    expect(viz.traffic.particles.map((p) => p.edge).sort()).toEqual(['api->orders', 'orders->worker']); // the consume edge is lifted onto the collapsed box
    c.advance(900);
    expect(viz.graph.getNode('orders').items).toEqual(['m1']);
    expect(got).toEqual(['publish', 'consume']);
    await viz.ready();
    expect(viz.graph.nodes.has('extra')).toBe(true);
    const skeleton = modelFromSpans(payload, { aliases: { orders: 'orders-q' } });
    expect(skeleton.nodes.find((n) => n.id === 'orders-q').kind).toBe('queue');
  });
});
