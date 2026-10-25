// SPDX-License-Identifier: Apache-2.0
import type { Registry, SourceFactory } from '../registry.js';

/**
 * Input adapters: everything that can feed traversals and structural events
 * into a visualization. A source is `{ start(sink) => stop }`; `viz.connect()`
 * accepts a source, a spec `{ type, ... }`, a URL string, an async iterable
 * or a plain function.
 */

export type Sink = { emit: (ev: any) => void; update: (ev: any) => void; error: (e: any) => void };
export type Source = { start: (sink: Sink) => () => void; id?: string };

/**
 * Parse a transport message into a list of events. Accepts JSON text or
 * objects: a single event, an array, or `{ events: [...] }`.
 */
export function parseMessage(data: any, parse?: (data: any) => any): any[] {
  let v = data;
  if (parse) v = parse(data);
  else if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return [];
    try {
      v = JSON.parse(s);
    } catch {
      return [];
    }
  }
  if (v == null) return [];
  if (Array.isArray(v)) return v;
  if (typeof v === 'object' && Array.isArray(v.events)) return v.events;
  return [v];
}

/** Dispatch events to the right sink channel. */
export function dispatch(sink: Sink, events: any[]): void {
  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue;
    if (typeof ev.type === 'string' && !('from' in ev) && ev.type !== 'primitive.op') sink.update(ev);
    else sink.emit(ev);
  }
}

/** Server-Sent Events source. */
export function sseSource(
  url: string,
  opts: { parse?: (data: any) => any; withCredentials?: boolean; eventName?: string; EventSource?: any } = {},
): Source {
  return {
    id: `sse:${url}`,
    start(sink) {
      const ES = opts.EventSource ?? (typeof EventSource !== 'undefined' ? EventSource : null);
      if (!ES) throw new Error('EventSource is not available in this environment');
      const es = new ES(url, { withCredentials: opts.withCredentials ?? false });
      const handler = (e: MessageEvent) => dispatch(sink, parseMessage(e.data, opts.parse));
      es.addEventListener(opts.eventName ?? 'message', handler);
      es.addEventListener('error', (e: any) => sink.error(e));
      return () => es.close();
    },
  };
}

/** WebSocket source. */
export function websocketSource(
  url: string,
  opts: {
    parse?: (data: any) => any;
    protocols?: string | string[];
    WebSocket?: any;
    reconnect?: boolean;
    reconnectDelay?: number;
    onOpen?: (ws: any) => void;
  } = {},
): Source {
  return {
    id: `ws:${url}`,
    start(sink) {
      const WS = opts.WebSocket ?? (typeof WebSocket !== 'undefined' ? WebSocket : null);
      if (!WS) throw new Error('WebSocket is not available in this environment');
      let stopped = false;
      let ws: any;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const open = () => {
        ws = new WS(url, opts.protocols);
        ws.addEventListener('message', (e: MessageEvent) => dispatch(sink, parseMessage(e.data, opts.parse)));
        ws.addEventListener('open', () => opts.onOpen?.(ws));
        ws.addEventListener('error', (e: any) => sink.error(e));
        ws.addEventListener('close', () => {
          if (!stopped && opts.reconnect) timer = setTimeout(open, opts.reconnectDelay ?? 1000);
        });
      };
      open();
      return () => {
        stopped = true;
        clearTimeout(timer);
        ws?.close();
      };
    },
  };
}

/**
 * Polling source: fetches a JSON endpoint on an interval. With `cursor`
 * (default) the last event timestamp is appended as `?since=<ts>`.
 */
export function pollSource(
  url: string,
  opts: {
    interval?: number;
    cursor?: boolean;
    parse?: (data: any) => any;
    fetch?: typeof fetch;
    headers?: Record<string, string>;
    cursorParam?: string;
  } = {},
): Source {
  return {
    id: `poll:${url}`,
    start(sink) {
      const f = opts.fetch ?? (typeof fetch !== 'undefined' ? fetch : null);
      if (!f) throw new Error('fetch is not available in this environment');
      let stopped = false;
      let since: number | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const run = async () => {
        if (stopped) return;
        try {
          let target = url;
          if ((opts.cursor ?? true) && since != null) {
            target += (url.includes('?') ? '&' : '?') + `${opts.cursorParam ?? 'since'}=${encodeURIComponent(since)}`;
          }
          const res = await f(target, { headers: opts.headers });
          const body = await res.text();
          const events = parseMessage(body, opts.parse);
          for (const ev of events) if (ev && typeof ev.ts === 'number') since = Math.max(since ?? 0, ev.ts);
          dispatch(sink, events);
        } catch (e) {
          sink.error(e);
        }
        if (!stopped) timer = setTimeout(run, opts.interval ?? 1000);
      };
      run();
      return () => {
        stopped = true;
        clearTimeout(timer);
      };
    },
  };
}

/** Consume any (async) iterable of events or event batches. */
export function iterableSource(iterable: AsyncIterable<any> | Iterable<any>): Source {
  return {
    id: 'iterable',
    start(sink) {
      let stopped = false;
      (async () => {
        try {
          for await (const batch of iterable as AsyncIterable<any>) {
            if (stopped) break;
            dispatch(sink, parseMessage(batch));
          }
        } catch (e) {
          if (!stopped) sink.error(e);
        }
      })();
      return () => {
        stopped = true;
      };
    },
  };
}

/** Custom function source: `fn(sink)` may return a stop function. */
export function functionSource(fn: (sink: Sink) => void | (() => void)): Source {
  return {
    id: 'function',
    start(sink) {
      const stop = fn(sink);
      return typeof stop === 'function' ? stop : () => {};
    },
  };
}

/** Timer source for demos and tests: `produce(tick)` returns events on every interval. */
export function timerSource(produce: (tick: number) => any, interval = 500): Source {
  return {
    id: 'timer',
    start(sink) {
      let tick = 0;
      const timer = setInterval(() => dispatch(sink, parseMessage(produce(tick++))), interval);
      return () => clearInterval(timer);
    },
  };
}

export const builtinSources: Record<string, SourceFactory> = {
  sse: (sink, spec) => sseSource(spec.url, spec).start(sink),
  websocket: (sink, spec) => websocketSource(spec.url, spec).start(sink),
  ws: (sink, spec) => websocketSource(spec.url, spec).start(sink),
  poll: (sink, spec) => pollSource(spec.url, spec).start(sink),
  iterable: (sink, spec) => iterableSource(spec.iterable).start(sink),
  function: (sink, spec) => functionSource(spec.fn).start(sink),
  timer: (sink, spec) => timerSource(spec.produce, spec.interval).start(sink),
};

/** Register the built-in sources on a registry (idempotent). */
export function installBuiltinSources(registry: Registry): Registry {
  for (const [type, f] of Object.entries(builtinSources)) if (!registry.sources.has(type)) registry.registerSource(type, f);
  return registry;
}

/** Resolve anything `viz.connect()` accepts into a Source. */
export function createSource(spec: any, registry?: Registry): Source {
  if (!spec) throw new Error('connect(): a source is required');
  if (typeof spec === 'string') {
    if (/^wss?:\/\//.test(spec)) return websocketSource(spec);
    return sseSource(spec);
  }
  if (typeof spec === 'function') return functionSource(spec);
  if (typeof spec.start === 'function') return spec;
  if (typeof spec[Symbol.asyncIterator] === 'function' || typeof spec[Symbol.iterator] === 'function') return iterableSource(spec);
  if (typeof spec.type === 'string') {
    const factory = registry?.sources.get(spec.type) ?? builtinSources[spec.type];
    if (!factory) throw new Error(`Unknown source type "${spec.type}"`);
    return { id: spec.type, start: (sink) => factory(sink, spec) };
  }
  throw new Error('connect(): unsupported source');
}
