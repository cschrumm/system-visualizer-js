// SPDX-License-Identifier: Apache-2.0
import type { Traversal, Source } from 'systemviz';

/**
 * OpenTelemetry adapter.
 *
 * Span kinds map to traversals the way the OTel messaging semantic
 * conventions describe them:
 * - CLIENT span  -> `call` from the span's service to the peer / server
 * - SERVER span  -> `call` from the parent's service (if known) to this service
 * - PRODUCER span -> `publish` from the service to the messaging destination
 * - CONSUMER span -> `consume` from the destination to the service; the gap
 *   between the producer's end and the consumer's start is reported as
 *   `attrs.queueDwell` (time spent in the queue)
 *
 * Spans may be given in OTLP JSON (`resourceSpans[].scopeSpans[].spans[]`,
 * attributes as `{ key, value: { stringValue } }`) or in a flat form
 * (`{ name, kind: 'PRODUCER', attributes: { ... }, resource: { 'service.name' } }`).
 */

const KINDS: Record<number, FlatSpan['kind']> = { 0: 'INTERNAL', 1: 'INTERNAL', 2: 'SERVER', 3: 'CLIENT', 4: 'PRODUCER', 5: 'CONSUMER' };

export interface FlatSpan {
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  name: string;
  kind: 'INTERNAL' | 'SERVER' | 'CLIENT' | 'PRODUCER' | 'CONSUMER';
  /** ms */
  start: number;
  /** ms */
  end: number;
  attributes: Record<string, any>;
  resource: Record<string, any>;
  status?: { code?: string | number; message?: string };
  links?: { traceId?: string; spanId?: string }[];
}

function anyValue(v: any): any {
  if (v == null || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('intValue' in v) return Number(v.intValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('boolValue' in v) return v.boolValue;
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(anyValue);
  if ('kvlistValue' in v) return attributesToObject(v.kvlistValue.values);
  return v;
}

function attributesToObject(attrs: any): Record<string, any> {
  if (!attrs) return {};
  if (!Array.isArray(attrs)) return { ...attrs };
  const out: Record<string, any> = {};
  for (const a of attrs) if (a && typeof a.key === 'string') out[a.key] = anyValue(a.value);
  return out;
}

function nanosToMs(t: any): number | undefined {
  if (t == null) return undefined;
  const n = typeof t === 'string' ? Number(BigInt(t) / 1000n) / 1000 : Number(t) / 1e6;
  return n;
}

/** Flatten OTLP JSON (or already flat spans) into {@link FlatSpan}s. */
export function flattenSpans(input: any): FlatSpan[] {
  const out: FlatSpan[] = [];
  const list = Array.isArray(input) ? input : [input];
  for (const item of list) {
    if (!item) continue;
    if (Array.isArray(item.resourceSpans)) {
      for (const rs of item.resourceSpans) {
        const resource = attributesToObject(rs.resource?.attributes);
        for (const ss of rs.scopeSpans ?? rs.instrumentationLibrarySpans ?? []) {
          for (const s of ss.spans ?? []) out.push(flattenOne(s, resource));
        }
      }
      continue;
    }
    if (Array.isArray(item.spans)) {
      for (const s of item.spans) out.push(flattenOne(s, attributesToObject(item.resource?.attributes ?? item.resource)));
      continue;
    }
    out.push(flattenOne(item, attributesToObject(item.resource?.attributes ?? item.resource)));
  }
  return out;
}

function flattenOne(s: any, resource: Record<string, any>): FlatSpan {
  const kindRaw = s.kind;
  const kind = typeof kindRaw === 'number' ? KINDS[kindRaw] ?? 'INTERNAL' : String(kindRaw ?? 'INTERNAL').replace(/^SPAN_KIND_/, '').toUpperCase();
  return {
    traceId: s.traceId,
    spanId: s.spanId,
    parentSpanId: s.parentSpanId || undefined,
    name: s.name,
    kind: kind as FlatSpan['kind'],
    start: s.start ?? nanosToMs(s.startTimeUnixNano) ?? 0,
    end: s.end ?? nanosToMs(s.endTimeUnixNano) ?? s.start ?? 0,
    attributes: attributesToObject(s.attributes),
    resource,
    status: s.status,
    links: (s.links ?? []).map((l: any) => ({ traceId: l.traceId, spanId: l.spanId })),
  };
}

export interface MapOptions {
  /** node id for the span's own service */
  serviceOf?: (span: FlatSpan) => string | undefined;
  /** node id of the remote side for CLIENT spans */
  peerOf?: (span: FlatSpan) => string | undefined;
  /** node id of the messaging destination */
  destinationOf?: (span: FlatSpan) => string | undefined;
  /** map service / destination names to node ids */
  aliases?: Record<string, string>;
  includeInternal?: boolean;
}

const defaultServiceOf = (s: FlatSpan): string | undefined => s.resource['service.name'] ?? s.attributes['service.name'];
const defaultPeerOf = (s: FlatSpan): string | undefined => s.attributes['peer.service'] ?? s.attributes['server.address'] ?? s.attributes['net.peer.name'] ?? s.attributes['db.system'] ?? s.attributes['db.name'] ?? s.attributes['rpc.service'];
const defaultDestinationOf = (s: FlatSpan): string | undefined => s.attributes['messaging.destination.name'] ?? s.attributes['messaging.destination'] ?? s.attributes['messaging.destination_publish.name'];

function isError(s: FlatSpan): boolean {
  const code = s.status?.code;
  return code === 2 || code === 'STATUS_CODE_ERROR' || code === 'ERROR' || s.attributes['error'] === true;
}

/** Convert spans to traversals. */
export function spansToTraversals(spansOrOtlp: any, opts: MapOptions = {}): Traversal[] {
  const spans = flattenSpans(spansOrOtlp);
  const aliases = opts.aliases ?? {};
  const alias = (id: string | undefined | null): string | undefined => (id == null ? undefined : aliases[id] ?? id);
  const serviceOf = (s: FlatSpan) => alias((opts.serviceOf ?? defaultServiceOf)(s));
  const peerOf = (s: FlatSpan) => alias((opts.peerOf ?? defaultPeerOf)(s));
  const destinationOf = (s: FlatSpan) => alias((opts.destinationOf ?? defaultDestinationOf)(s));
  const byId = new Map(spans.filter((s) => s.spanId).map((s) => [s.spanId as string, s]));
  /** producers by destination */
  const producers = new Map<string, FlatSpan[]>();
  for (const s of spans) {
    if (s.kind !== 'PRODUCER') continue;
    const d = destinationOf(s);
    if (!d) continue;
    if (!producers.has(d)) producers.set(d, []);
    producers.get(d)!.push(s);
  }
  const out: Traversal[] = [];
  for (const s of spans) {
    const self = serviceOf(s);
    const duration = Math.max(0, s.end - s.start);
    const status = isError(s) ? 'error' : 'ok';
    const base = { ts: s.start, duration, status, traceId: s.traceId, attrs: { span: s.name, spanId: s.spanId, ...s.attributes } };
    switch (s.kind) {
      case 'CLIENT': {
        const peer = peerOf(s);
        if (self && peer && self !== peer) out.push({ ...base, from: self, to: peer, kind: s.attributes['db.system'] ? 'read' : 'call' });
        break;
      }
      case 'SERVER': {
        const parent = s.parentSpanId ? byId.get(s.parentSpanId) : undefined;
        const from = parent ? serviceOf(parent) : alias(s.attributes['client.address'] ?? s.attributes['http.client_ip']);
        // a CLIENT parent already produced this call; only emit when the caller is otherwise unknown
        if (self && from && from !== self && (!parent || parent.kind !== 'CLIENT')) out.push({ ...base, from, to: self, kind: 'call' });
        break;
      }
      case 'PRODUCER': {
        const d = destinationOf(s);
        if (self && d) out.push({ ...base, from: self, to: d, kind: 'publish', payload: s.attributes['messaging.message.id'] ?? s.spanId });
        break;
      }
      case 'CONSUMER': {
        const d = destinationOf(s);
        if (!self || !d) break;
        // correlate with the producer through links (preferred) or the same trace
        let producer: FlatSpan | undefined;
        for (const l of s.links ?? []) {
          const p = l.spanId ? byId.get(l.spanId) : undefined;
          if (p && p.kind === 'PRODUCER') producer = p;
        }
        if (!producer && s.parentSpanId) {
          const p = byId.get(s.parentSpanId);
          if (p?.kind === 'PRODUCER') producer = p;
        }
        if (!producer) {
          const candidates = (producers.get(d) ?? []).filter((p) => p.traceId === s.traceId && p.end <= s.start);
          producer = candidates.sort((a, b) => b.end - a.end)[0];
        }
        const queueDwell = producer ? Math.max(0, s.start - producer.end) : undefined;
        out.push({ ...base, from: d, to: self, kind: 'consume', attrs: { ...base.attrs, queueDwell, producerSpanId: producer?.spanId } });
        break;
      }
      default:
        if (opts.includeInternal && self) out.push({ ...base, from: self, to: self, kind: 'call' });
    }
  }
  return out.sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
}

/**
 * Wrap any source so that OTLP payloads are converted to traversals before
 * they reach the visualization: `viz.connect(otelSource(sseSource('/otlp')))`.
 */
export function otelSource(inner: Source, opts?: MapOptions): Source {
  return {
    id: `otel:${inner.id ?? 'source'}`,
    start(sink) {
      return inner.start({
        emit: (payload) => {
          const events = spansToTraversals(payload, opts);
          if (events.length) sink.emit(events);
        },
        update: sink.update,
        error: sink.error,
      });
    },
  };
}

/**
 * Derive a model skeleton (services as nodes, destinations as queues, edges
 * from traversals) from a batch of spans, useful to bootstrap a diagram.
 */
export function modelFromSpans(spansOrOtlp: any, opts: MapOptions = {}) {
  const traversals = spansToTraversals(spansOrOtlp, opts);
  const spans = flattenSpans(spansOrOtlp);
  const destinations = new Set<string>();
  const aliases = opts.aliases ?? {};
  for (const s of spans) {
    if (s.kind === 'PRODUCER' || s.kind === 'CONSUMER') {
      const d = (opts.destinationOf ?? defaultDestinationOf)(s);
      if (d) destinations.add(aliases[d] ?? d);
    }
  }
  const nodes = new Map<string, any>();
  const edges = new Map<string, any>();
  for (const t of traversals) {
    for (const id of [t.from, t.to]) if (!nodes.has(id)) nodes.set(id, { id, kind: destinations.has(id) ? 'queue' : 'service' });
    const key = `${t.from}->${t.to}`;
    if (!edges.has(key)) edges.set(key, { from: t.from, to: t.to, kind: t.kind });
  }
  return { version: 1, nodes: [...nodes.values()], edges: [...edges.values()] };
}
