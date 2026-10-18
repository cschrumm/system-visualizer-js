// SPDX-License-Identifier: Apache-2.0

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
 *
 * @typedef {import('systemviz').Traversal} Traversal
 */

const KINDS = { 0: 'INTERNAL', 1: 'INTERNAL', 2: 'SERVER', 3: 'CLIENT', 4: 'PRODUCER', 5: 'CONSUMER' };

/**
 * @typedef {object} FlatSpan
 * @property {string} [traceId]
 * @property {string} [spanId]
 * @property {string} [parentSpanId]
 * @property {string} name
 * @property {'INTERNAL' | 'SERVER' | 'CLIENT' | 'PRODUCER' | 'CONSUMER'} kind
 * @property {number} start  ms
 * @property {number} end  ms
 * @property {Record<string, any>} attributes
 * @property {Record<string, any>} resource
 * @property {{ code?: string | number, message?: string }} [status]
 * @property {{ traceId?: string, spanId?: string }[]} [links]
 */

/** @param {any} v */
function anyValue(v) {
  if (v == null || typeof v !== 'object') return v;
  if ('stringValue' in v) return v.stringValue;
  if ('intValue' in v) return Number(v.intValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('boolValue' in v) return v.boolValue;
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(anyValue);
  if ('kvlistValue' in v) return attributesToObject(v.kvlistValue.values);
  return v;
}

/** @param {any} attrs */
function attributesToObject(attrs) {
  if (!attrs) return {};
  if (!Array.isArray(attrs)) return { ...attrs };
  /** @type {Record<string, any>} */
  const out = {};
  for (const a of attrs) if (a && typeof a.key === 'string') out[a.key] = anyValue(a.value);
  return out;
}

/** @param {any} t */
function nanosToMs(t) {
  if (t == null) return undefined;
  const n = typeof t === 'string' ? Number(BigInt(t) / 1000n) / 1000 : Number(t) / 1e6;
  return n;
}

/**
 * Flatten OTLP JSON (or already flat spans) into {@link FlatSpan}s.
 * @param {any} input
 * @returns {FlatSpan[]}
 */
export function flattenSpans(input) {
  /** @type {FlatSpan[]} */
  const out = [];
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

/**
 * @param {any} s
 * @param {Record<string, any>} resource
 * @returns {FlatSpan}
 */
function flattenOne(s, resource) {
  const kindRaw = s.kind;
  const kind = typeof kindRaw === 'number' ? KINDS[kindRaw] ?? 'INTERNAL' : String(kindRaw ?? 'INTERNAL').replace(/^SPAN_KIND_/, '').toUpperCase();
  return {
    traceId: s.traceId,
    spanId: s.spanId,
    parentSpanId: s.parentSpanId || undefined,
    name: s.name,
    kind: /** @type {any} */ (kind),
    start: s.start ?? nanosToMs(s.startTimeUnixNano) ?? 0,
    end: s.end ?? nanosToMs(s.endTimeUnixNano) ?? s.start ?? 0,
    attributes: attributesToObject(s.attributes),
    resource,
    status: s.status,
    links: (s.links ?? []).map((l) => ({ traceId: l.traceId, spanId: l.spanId })),
  };
}

/**
 * @typedef {object} MapOptions
 * @property {(span: FlatSpan) => string | undefined} [serviceOf]  node id for the span's own service
 * @property {(span: FlatSpan) => string | undefined} [peerOf]  node id of the remote side for CLIENT spans
 * @property {(span: FlatSpan) => string | undefined} [destinationOf]  node id of the messaging destination
 * @property {Record<string, string>} [aliases]  map service / destination names to node ids
 * @property {boolean} [includeInternal]
 */

/** @param {FlatSpan} s */
const defaultServiceOf = (s) => s.resource['service.name'] ?? s.attributes['service.name'];
/** @param {FlatSpan} s */
const defaultPeerOf = (s) => s.attributes['peer.service'] ?? s.attributes['server.address'] ?? s.attributes['net.peer.name'] ?? s.attributes['db.system'] ?? s.attributes['db.name'] ?? s.attributes['rpc.service'];
/** @param {FlatSpan} s */
const defaultDestinationOf = (s) => s.attributes['messaging.destination.name'] ?? s.attributes['messaging.destination'] ?? s.attributes['messaging.destination_publish.name'];

/** @param {FlatSpan} s */
function isError(s) {
  const code = s.status?.code;
  return code === 2 || code === 'STATUS_CODE_ERROR' || code === 'ERROR' || s.attributes['error'] === true;
}

/**
 * Convert spans to traversals.
 * @param {any} spansOrOtlp
 * @param {MapOptions} [opts]
 * @returns {Traversal[]}
 */
export function spansToTraversals(spansOrOtlp, opts = {}) {
  const spans = flattenSpans(spansOrOtlp);
  const aliases = opts.aliases ?? {};
  const alias = (id) => (id == null ? undefined : aliases[id] ?? id);
  const serviceOf = (s) => alias((opts.serviceOf ?? defaultServiceOf)(s));
  const peerOf = (s) => alias((opts.peerOf ?? defaultPeerOf)(s));
  const destinationOf = (s) => alias((opts.destinationOf ?? defaultDestinationOf)(s));
  const byId = new Map(spans.filter((s) => s.spanId).map((s) => [s.spanId, s]));
  /** @type {Map<string, FlatSpan[]>} producers by destination */
  const producers = new Map();
  for (const s of spans) {
    if (s.kind !== 'PRODUCER') continue;
    const d = destinationOf(s);
    if (!d) continue;
    if (!producers.has(d)) producers.set(d, []);
    /** @type {FlatSpan[]} */ (producers.get(d)).push(s);
  }
  /** @type {Traversal[]} */
  const out = [];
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
        let producer;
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
 * @param {import('systemviz').Source} inner
 * @param {MapOptions} [opts]
 * @returns {import('systemviz').Source}
 */
export function otelSource(inner, opts) {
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
 * @param {any} spansOrOtlp
 * @param {MapOptions} [opts]
 */
export function modelFromSpans(spansOrOtlp, opts = {}) {
  const traversals = spansToTraversals(spansOrOtlp, opts);
  const spans = flattenSpans(spansOrOtlp);
  const destinations = new Set();
  const aliases = opts.aliases ?? {};
  for (const s of spans) {
    if (s.kind === 'PRODUCER' || s.kind === 'CONSUMER') {
      const d = (opts.destinationOf ?? defaultDestinationOf)(s);
      if (d) destinations.add(aliases[d] ?? d);
    }
  }
  /** @type {Map<string, any>} */
  const nodes = new Map();
  /** @type {Map<string, any>} */
  const edges = new Map();
  for (const t of traversals) {
    for (const id of [t.from, t.to]) if (!nodes.has(id)) nodes.set(id, { id, kind: destinations.has(id) ? 'queue' : 'service' });
    const key = `${t.from}->${t.to}`;
    if (!edges.has(key)) edges.set(key, { from: t.from, to: t.to, kind: t.kind });
  }
  return { version: 1, nodes: [...nodes.values()], edges: [...edges.values()] };
}
