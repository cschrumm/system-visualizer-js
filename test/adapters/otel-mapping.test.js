import { describe, it, expect } from 'vitest';
import { spansToTraversals, flattenSpans, otelSource, modelFromSpans } from '@systemviz/adapter-otel';
import { functionSource } from 'systemviz';

const ms = (n) => String(BigInt(n) * 1000000n);
const otlp = {
  resourceSpans: [
    {
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'api' } }] },
      scopeSpans: [{ spans: [
        { traceId: 't1', spanId: 's1', name: 'POST /orders', kind: 2, startTimeUnixNano: ms(1000), endTimeUnixNano: ms(1050), attributes: [{ key: 'client.address', value: { stringValue: 'web' } }] },
        { traceId: 't1', spanId: 's2', parentSpanId: 's1', name: 'orders send', kind: 4, startTimeUnixNano: ms(1010), endTimeUnixNano: ms(1020), attributes: [{ key: 'messaging.destination.name', value: { stringValue: 'orders' } }, { key: 'messaging.message.id', value: { stringValue: 'm1' } }] },
        { traceId: 't1', spanId: 's3', parentSpanId: 's1', name: 'SELECT', kind: 3, startTimeUnixNano: ms(1030), endTimeUnixNano: ms(1045), attributes: [{ key: 'db.system', value: { stringValue: 'postgres' } }], status: { code: 2 } },
      ] }],
    },
    {
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'worker' } }] },
      scopeSpans: [{ spans: [
        { traceId: 't1', spanId: 's4', name: 'orders process', kind: 5, startTimeUnixNano: ms(1500), endTimeUnixNano: ms(1600), attributes: [{ key: 'messaging.destination.name', value: { stringValue: 'orders' } }], links: [{ traceId: 't1', spanId: 's2' }] },
      ] }],
    },
  ],
};

describe('@systemviz/adapter-otel', () => {
  it('flattens OTLP JSON', () => {
    const spans = flattenSpans(otlp);
    expect(spans.length).toBe(4);
    expect(spans[1]).toMatchObject({ kind: 'PRODUCER', start: 1010, end: 1020, resource: { 'service.name': 'api' }, attributes: { 'messaging.destination.name': 'orders' } });
  });
  it('maps span kinds to traversals with queue dwell time', () => {
    const t = spansToTraversals(otlp, { aliases: { postgres: 'db' } });
    expect(t.map((x) => `${x.from}>${x.to}:${x.kind}:${x.status}`)).toEqual([
      'web>api:call:ok',
      'api>orders:publish:ok',
      'api>db:read:error',
      'orders>worker:consume:ok',
    ]);
    const consume = t[3];
    expect(consume.attrs.queueDwell).toBe(480);
    expect(consume.attrs.producerSpanId).toBe('s2');
    expect(t[1].payload).toBe('m1');
    expect(t[1].duration).toBe(10);
    expect(t.every((x) => x.traceId === 't1')).toBe(true);
  });
  it('accepts flat spans and custom resolvers', () => {
    const t = spansToTraversals([{ name: 'x', kind: 'CLIENT', start: 1, end: 2, attributes: { 'peer.service': 'b' }, resource: { 'service.name': 'a' } }], { serviceOf: () => 'A' });
    expect(t).toEqual([expect.objectContaining({ from: 'A', to: 'b', kind: 'call' })]);
  });
  it('wraps sources', async () => {
    const got = [];
    const src = otelSource(functionSource((sink) => { sink.emit(otlp); }));
    src.start({ emit: (e) => got.push(...e), update() {}, error() {} });
    expect(got.length).toBe(4);
  });
  it('derives a model skeleton', () => {
    const m = modelFromSpans(otlp);
    expect(m.nodes.find((n) => n.id === 'orders').kind).toBe('queue');
    expect(m.edges.length).toBe(4);
  });
});
