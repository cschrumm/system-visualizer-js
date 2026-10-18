import { vi } from 'vitest';

export class FakeEventSource {
  static instances = [];
  constructor(url, init) {
    this.url = url;
    this.init = init;
    this.listeners = new Map();
    this.closed = false;
    FakeEventSource.instances.push(this);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, payload) {
    for (const fn of this.listeners.get(type) ?? []) fn(payload);
  }
  message(data) {
    this.dispatch('message', { data: typeof data === 'string' ? data : JSON.stringify(data) });
  }
  named(name, data) {
    this.dispatch(name, { data: JSON.stringify(data) });
  }
  error(e = new Error('sse error')) {
    this.dispatch('error', e);
  }
  close() {
    this.closed = true;
  }
}

export class FakeWebSocket {
  static instances = [];
  constructor(url, protocols) {
    this.url = url;
    this.protocols = protocols;
    this.listeners = new Map();
    this.closed = false;
    FakeWebSocket.instances.push(this);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, payload) {
    for (const fn of this.listeners.get(type) ?? []) fn(payload);
  }
  open() {
    this.dispatch('open', {});
  }
  message(data) {
    this.dispatch('message', { data: typeof data === 'string' ? data : JSON.stringify(data) });
  }
  serverClose() {
    this.dispatch('close', {});
  }
  close() {
    this.closed = true;
  }
}

/** fetch stub recording calls; `responder(url, init)` returns the body (string or object). */
export function fakeFetch(responder) {
  const calls = [];
  const fn = vi.fn(async (url, init) => {
    calls.push({ url: String(url), init });
    const body = await responder(String(url), init);
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    const type = typeof body === 'string' ? 'text/plain' : 'application/json';
    return { ok: true, status: 200, headers: { get: () => type }, text: async () => text, json: async () => JSON.parse(text) };
  });
  fn.calls = calls;
  return fn;
}

/** Minimal stand-in for WebGLRenderer so the three renderer runs headless. */
export function fakeRenderer() {
  const r = { renders: 0, disposed: false, domElement: null, render() { r.renders++; }, setSize() {}, setPixelRatio() {}, dispose() { r.disposed = true; } };
  if (typeof document !== 'undefined') r.domElement = document.createElement('canvas');
  return r;
}

export function reset() {
  FakeEventSource.instances = [];
  FakeWebSocket.instances = [];
}
