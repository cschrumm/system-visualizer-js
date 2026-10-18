import { describe, it, expect, afterEach, vi } from 'vitest';
import { createSystemViz, createSource, sseSource, websocketSource, pollSource, iterableSource, functionSource, timerSource, parseMessage, installBuiltinSources, createRegistry } from 'systemviz';
import { FakeEventSource, FakeWebSocket, fakeFetch, reset } from '../helpers/fakes.js';
import { demoModel } from '../helpers/fixtures.js';

const sink = () => ({ emitted: [], updated: [], errors: [], emit(e) { this.emitted.push(e); }, update(e) { this.updated.push(e); }, error(e) { this.errors.push(e); } });

afterEach(() => {
  reset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('message parsing and dispatch', () => {
  it('parseMessage handles strings, objects, arrays, envelopes and custom parsers', () => {
    expect(parseMessage(' ')).toEqual([]);
    expect(parseMessage('{"from":"a","to":"b"}')).toEqual([{ from: 'a', to: 'b' }]);
    expect(parseMessage({ events: [1, 2] })).toEqual([1, 2]);
    expect(parseMessage(null)).toEqual([]);
    expect(parseMessage('a;b', (s) => s.split(';').map((from) => ({ from })))).toEqual([{ from: 'a' }, { from: 'b' }]);
  });
  it('routes structural events to update and everything else to emit', () => {
    const s = sink();
    const src = functionSource((k) => { k.emit({ from: 'a', to: 'b' }); });
    src.start(s);
    const { dispatch } = /** @type {any} */ ({});
    void dispatch;
    const f = iterableSource([[{ type: 'node.add', node: { id: 'x' } }, { type: 'primitive.op', id: 'x', op: 'push' }, { from: 'x', to: 'y' }, 'junk']]);
    const s2 = sink();
    f.start(s2);
    return new Promise((r) => setTimeout(r, 5)).then(() => {
      expect(s2.updated).toEqual([{ type: 'node.add', node: { id: 'x' } }]);
      expect(s2.emitted).toEqual([{ type: 'primitive.op', id: 'x', op: 'push' }, { from: 'x', to: 'y' }]);
      expect(s.emitted.length).toBe(1);
    });
  });
});

describe('sources', () => {
  it('sse honours eventName, credentials, errors and close', () => {
    const s = sink();
    const stop = sseSource('/e', { EventSource: FakeEventSource, eventName: 'traffic', withCredentials: true }).start(s);
    const es = FakeEventSource.instances[0];
    expect(es.init).toEqual({ withCredentials: true });
    es.named('traffic', { from: 'a', to: 'b' });
    es.message({ from: 'ignored', to: 'x' });
    es.error();
    expect(s.emitted).toEqual([{ from: 'a', to: 'b' }]);
    expect(s.errors.length).toBe(1);
    stop();
    expect(es.closed).toBe(true);
    expect(() => sseSource('/e', { EventSource: null }).start(s)).toThrow(/EventSource/);
  });
  it('websocket reconnects after close until stopped', () => {
    vi.useFakeTimers();
    const s = sink();
    const onOpen = vi.fn();
    const stop = websocketSource('ws://x', { WebSocket: FakeWebSocket, reconnect: true, reconnectDelay: 50, protocols: ['v1'], onOpen }).start(s);
    const ws = FakeWebSocket.instances[0];
    expect(ws.protocols).toEqual(['v1']);
    ws.open();
    expect(onOpen).toHaveBeenCalledWith(ws);
    ws.message([{ from: 'a', to: 'b' }]);
    ws.serverClose();
    vi.advanceTimersByTime(60);
    expect(FakeWebSocket.instances.length).toBe(2);
    stop();
    FakeWebSocket.instances[1].serverClose();
    vi.advanceTimersByTime(100);
    expect(FakeWebSocket.instances.length).toBe(2);
    expect(FakeWebSocket.instances[1].closed).toBe(true);
    expect(s.emitted).toEqual([{ from: 'a', to: 'b' }]);
  });
  it('uses global EventSource/WebSocket when available', () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal('WebSocket', FakeWebSocket);
    createSource('/events').start(sink());
    createSource('wss://host/ws').start(sink());
    expect(FakeEventSource.instances[0].url).toBe('/events');
    expect(FakeWebSocket.instances[0].url).toBe('wss://host/ws');
  });
  it('poll appends the cursor, sends headers, survives errors and stops', async () => {
    vi.useFakeTimers();
    let n = 0;
    const fetch = fakeFetch(async () => {
      n++;
      if (n === 2) throw new Error('boom');
      return { events: [{ from: 'a', to: 'b', ts: n * 100 }] };
    });
    const s = sink();
    const stop = pollSource('/api/events?x=1', { fetch, interval: 100, headers: { a: 'b' } }).start(s);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch.calls[0].url).toBe('/api/events?x=1');
    expect(fetch.calls[0].init.headers).toEqual({ a: 'b' });
    await vi.advanceTimersByTimeAsync(100);
    expect(s.errors.length).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(fetch.calls[2].url).toBe('/api/events?x=1&since=100');
    stop();
    await vi.advanceTimersByTimeAsync(500);
    expect(fetch.calls.length).toBe(3);
    expect(s.emitted.length).toBe(2);
    const noCursor = fakeFetch(async () => []);
    pollSource('/p', { fetch: noCursor, cursor: false, cursorParam: 'after' }).start(sink());
    await vi.advanceTimersByTimeAsync(1);
    expect(noCursor.calls[0].url).toBe('/p');
  });
  it('iterable sources consume sync and async iterables and report errors', async () => {
    const s = sink();
    iterableSource([{ from: 'a', to: 'b' }]).start(s);
    async function* gen() {
      yield { from: 'c', to: 'd' };
      throw new Error('stream broke');
    }
    const stop = iterableSource(gen()).start(s);
    await new Promise((r) => setTimeout(r, 5));
    expect(s.emitted.map((e) => e.from)).toEqual(['a', 'c']);
    expect(s.errors[0].message).toBe('stream broke');
    stop();
  });
  it('timer and function sources', async () => {
    vi.useFakeTimers();
    const s = sink();
    const stop = timerSource((t) => [{ from: 'a', to: 'b', n: t }], 10).start(s);
    vi.advanceTimersByTime(35);
    stop();
    vi.advanceTimersByTime(50);
    expect(s.emitted.map((e) => e.n)).toEqual([0, 1, 2]);
    expect(typeof functionSource(() => {}).start(s)).toBe('function');
  });
  it('createSource resolves specs through the registry', () => {
    const registry = createRegistry();
    installBuiltinSources(registry);
    registry.registerSource('custom', (k, spec) => { k.emit({ from: spec.a, to: 'b' }); return () => {}; });
    const s = sink();
    createSource({ type: 'custom', a: 'q' }, registry).start(s);
    expect(s.emitted).toEqual([{ from: 'q', to: 'b' }]);
    expect(createSource({ start: () => () => {}, id: 'mine' }).id).toBe('mine');
    expect(() => createSource(null)).toThrow(/required/);
    expect(() => createSource(42)).toThrow(/unsupported/);
    expect(() => createSource({ type: 'nope' })).toThrow(/Unknown source type/);
  });
});

describe('viz.connect', () => {
  it('emits connect/disconnect, routes update errors and stops everything on dispose', async () => {
    const viz = createSystemViz(null, { clock: 'manual' });
    await viz.load(demoModel());
    const events = [];
    viz.on('connect', () => events.push('connect'));
    viz.on('disconnect', () => events.push('disconnect'));
    viz.on('error', (e) => events.push(`error:${e.message}`));
    let stopped = 0;
    const stop = viz.connect(functionSource((k) => { k.update({ type: 'node.add', node: { id: 'api' } }); return () => stopped++; }));
    stop();
    viz.connect(functionSource(() => () => stopped++));
    viz.dispose();
    expect(stopped).toBe(2);
    // the source runs synchronously inside connect(), so its error precedes the connect event
    expect(events).toEqual(['error:Element "api" already exists', 'connect', 'disconnect', 'connect', 'disconnect']);
  });
});
