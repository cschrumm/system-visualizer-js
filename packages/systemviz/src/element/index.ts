// SPDX-License-Identifier: Apache-2.0
import { createSystemViz } from '../viz.js';
import { parse } from '../dsl/index.js';
import { svgRenderer } from '../svg/index.js';
import type { SystemViz, RendererFactory, LoadOptions } from '../viz.js';

/**
 * `<system-viz>` custom element.
 *
 * ```html
 * <system-viz src="model.json" stream="/events" renderer="svg"></system-viz>
 * <system-viz renderer="three" camera="perspective">
 *   service api
 *   queue jobs
 *   api -> jobs : publish
 * </system-viz>
 * ```
 *
 * Attributes: `src` (JSON or DSL URL, by extension), `dsl` (inline DSL text),
 * `stream` (SSE or WebSocket URL), `renderer` (`svg` | `three`), `camera`,
 * `theme`, `layout` (JSON), `fit`. The element content is treated as DSL.
 *
 * Importing `systemviz/element/define` registers the element; this module has
 * no side effects and exports {@link defineElement} for manual registration.
 */
const Base = typeof HTMLElement !== 'undefined' ? HTMLElement : (class {} as unknown as typeof HTMLElement);

export class SystemVizElement extends Base {
  static get observedAttributes() {
    return ['src', 'dsl', 'stream', 'renderer', 'camera', 'theme', 'layout'];
  }

  viz: SystemViz | null = null;
  _disconnect: (() => void) | null = null;
  _ready = false;
  loaded: Promise<void> | null = null;

  connectedCallback() {
    if (!this.style.display) this.style.display = 'block';
    if (!this.style.minHeight) this.style.minHeight = '240px';
    this._ready = true;
    this.loaded = this._init();
  }

  disconnectedCallback() {
    this._teardown();
    this._ready = false;
  }

  attributeChangedCallback(name: string, oldValue: string | null, newValue: string | null) {
    if (!this._ready || oldValue === newValue) return;
    if (name === 'stream') this._connectStream();
    else if (name === 'theme' && this.viz) this.viz.setTheme(newValue ?? 'light');
    else if (name === 'layout' && this.viz) this.viz.relayout(this._layoutOptions());
    else this.loaded = this._init();
  }

  _layoutOptions(): Record<string, any> {
    const raw = this.getAttribute('layout');
    if (!raw) return {};
    try {
      return JSON.parse(raw);
    } catch {
      // "engine=layered dir=right" shorthand
      const out: Record<string, any> = {};
      for (const part of raw.split(/\s+/)) {
        const [k, v] = part.split('=');
        if (k) out[k] = v === undefined ? true : Number.isNaN(Number(v)) ? v : Number(v);
      }
      return out;
    }
  }

  async _init(): Promise<void> {
    this._teardown();
    const rendererName = this.getAttribute('renderer') ?? 'svg';
    let renderer: RendererFactory;
    if (rendererName === 'three') {
      const mod = await import('../three/index.js');
      renderer = mod.threeRenderer({ camera: (this.getAttribute('camera') ?? 'orthographic') as any });
    } else {
      renderer = svgRenderer();
    }
    const viz = createSystemViz(this, {
      renderer,
      theme: this.getAttribute('theme') ?? undefined,
      layout: this._layoutOptions(),
    });
    this.viz = viz;
    viz.on('select', (id) => this.dispatchEvent(new CustomEvent('select', { detail: { id }, bubbles: true })));
    viz.on('layout', (scene) => this.dispatchEvent(new CustomEvent('layout', { detail: { scene }, bubbles: true })));
    viz.on('error', (error) => this.dispatchEvent(new CustomEvent('error', { detail: { error }, bubbles: true })));
    const model = await this._loadModel();
    if (model && this.viz === viz) {
      await viz.load(model);
      if (this.hasAttribute('fit')) viz.fit();
    }
    this._connectStream();
    this.dispatchEvent(new CustomEvent('ready', { detail: { viz }, bubbles: true }));
  }

  async _loadModel(): Promise<any> {
    const src = this.getAttribute('src');
    const dsl = this.getAttribute('dsl') ?? (this.textContent?.trim() ? this.textContent : null);
    if (src) {
      const res = await fetch(src);
      const text = await res.text();
      const isJson = /\.json(\?|$)/i.test(src) || (res.headers.get('content-type') ?? '').includes('json') || text.trim().startsWith('{');
      return isJson ? JSON.parse(text) : parse(text);
    }
    if (dsl) return parse(dsl);
    return null;
  }

  _connectStream() {
    this._disconnect?.();
    this._disconnect = null;
    const stream = this.getAttribute('stream');
    if (stream && this.viz) this._disconnect = this.viz.connect(stream);
  }

  _teardown() {
    this._disconnect?.();
    this._disconnect = null;
    this.viz?.dispose();
    this.viz = null;
  }

  /** Load a model object, JSON text or DSL text programmatically (see `SystemViz.load`). */
  async load(model: any, options?: LoadOptions) {
    if (!this.viz) await this.loaded;
    return this.viz?.load(model, options);
  }
}

/** Register the element under a tag name (idempotent). */
export function defineElement(tag = 'system-viz'): boolean {
  if (typeof customElements === 'undefined') return false;
  if (customElements.get(tag) === SystemVizElement) return true;
  try {
    customElements.define(tag, SystemVizElement);
    return true;
  } catch {
    // the tag is taken by another class, or this class is already registered under another tag
    return false;
  }
}
