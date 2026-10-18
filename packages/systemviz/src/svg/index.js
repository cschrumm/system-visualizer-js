// SPDX-License-Identifier: Apache-2.0
import { luminance } from '../util/color.js';
import { defaultColorizeNode } from '../traffic/engine.js';
import { boundsInfo } from '../layout/scene.js';

/** @typedef {import('../viz.js').RendererInstance} RendererInstance */
/**
 * SVG renderer: a standalone 2D renderer that reads the positioned scene.
 * `renderToString()` works without a DOM (Node, build pipelines);
 * `svgRenderer()` returns a live renderer factory for `createSystemViz`.
 *
 * @typedef {import('../layout/scene.js').PositionedScene} PositionedScene
 * @typedef {import('../layout/scene.js').PositionedNode} PositionedNode
 * @typedef {import('../theme.js').Theme} Theme
 */

/**
 * @typedef {object} SvgOptions
 * @property {'auto' | 'flat' | 'stack' | 'oblique'} [layerMode]  how z-planes are projected to 2D
 * @property {number} [layerGap]  gap between stacked layers (stack mode)
 * @property {{ x: number, y: number }} [oblique]  shift per world unit of z (oblique mode)
 * @property {boolean} [labels]
 * @property {boolean} [arrows]
 * @property {number} [padding]
 * @property {boolean} [interactive]
 * @property {boolean} [layerPlanes]
 * @property {string} [title]
 * @property {string} [className]
 * @property {number} [transition]  ms for position transitions
 */

/** @param {string} s */
export function escapeXml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/** @param {number} n */
const f = (n) => (Math.round(n * 100) / 100).toString();

/**
 * Build the projection used to map scene (x, y, z) to SVG (x, y).
 * @param {PositionedScene} scene
 * @param {SvgOptions} opts
 */
export function makeProjection(scene, opts) {
  const layers = [...scene.layers].sort((a, b) => a.z - b.z);
  let mode = opts.layerMode ?? 'auto';
  if (mode === 'auto') mode = layers.length > 1 ? 'stack' : 'flat';
  if (mode === 'flat' || layers.length <= 1) return { mode, project: (/** @type {{x:number,y:number,z?:number}} */ p) => ({ x: p.x, y: p.y }) };
  if (mode === 'oblique') {
    const k = opts.oblique ?? { x: 0.35, y: -0.5 };
    return { mode, project: (/** @type {{x:number,y:number,z?:number}} */ p) => ({ x: p.x + (p.z ?? 0) * k.x, y: p.y + (p.z ?? 0) * k.y }) };
  }
  // stack: layers in rows from highest z to lowest (top of the page = highest layer)
  const gap = opts.layerGap ?? 60;
  /** @type {Map<number, number>} */
  const offsetByZ = new Map();
  let y = 0;
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    offsetByZ.set(l.z, y - (l.y - l.height / 2));
    y += l.height + gap;
  }
  const zs = [...offsetByZ.keys()].sort((a, b) => a - b);
  /** @param {number} z */
  const offsetFor = (z) => {
    if (offsetByZ.has(z)) return /** @type {number} */ (offsetByZ.get(z));
    // interpolate for points between planes (risers)
    let lo = zs[0];
    let hi = zs[zs.length - 1];
    for (const v of zs) {
      if (v <= z) lo = v;
      if (v >= z) {
        hi = v;
        break;
      }
    }
    if (lo === hi) return /** @type {number} */ (offsetByZ.get(lo));
    const t = (z - lo) / (hi - lo);
    return /** @type {number} */ (offsetByZ.get(lo)) + (/** @type {number} */ (offsetByZ.get(hi)) - /** @type {number} */ (offsetByZ.get(lo))) * t;
  };
  return { mode, project: (/** @type {{x:number,y:number,z?:number}} */ p) => ({ x: p.x, y: p.y + offsetFor(p.z ?? 0) }) };
}

/**
 * Compute the SVG viewBox for a scene under a projection.
 * @param {PositionedScene} scene
 * @param {(p: { x: number, y: number, z?: number }) => { x: number, y: number }} project
 * @param {number} padding
 */
export function computeViewBox(scene, project, padding) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y) => {
    minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
  };
  for (const l of scene.layers) {
    const p = project(l);
    add(p.x - l.width / 2, p.y - l.height / 2);
    add(p.x + l.width / 2, p.y + l.height / 2);
  }
  for (const n of [...scene.nodes, ...scene.groups]) {
    const p = project(n);
    add(p.x - n.width / 2, p.y - n.height / 2 - 16);
    add(p.x + n.width / 2, p.y + n.height / 2);
  }
  for (const e of scene.edges) for (const pt of e.points) {
    const p = project(pt);
    add(p.x, p.y);
  }
  if (!Number.isFinite(minX)) return { x: 0, y: 0, width: 100, height: 100 };
  return { x: minX - padding, y: minY - padding, width: maxX - minX + padding * 2, height: maxY - minY + padding * 2 };
}

/**
 * SVG path for a node shape centred at (0,0).
 * @param {PositionedNode} n
 */
export function shapePath(n) {
  const w = n.width, h = n.height, x = -w / 2, y = -h / 2;
  switch (n.style.shape) {
    case 'cylinder': {
      const ry = Math.min(10, h * 0.18);
      return `M${f(x)},${f(y + ry)} a${f(w / 2)},${f(ry)} 0 0 1 ${f(w)},0 v${f(h - 2 * ry)} a${f(w / 2)},${f(ry)} 0 0 1 ${f(-w)},0 z M${f(x)},${f(y + ry)} a${f(w / 2)},${f(ry)} 0 0 0 ${f(w)},0`;
    }
    case 'hexagon': {
      const c = Math.min(h / 2, w * 0.15);
      return `M${f(x + c)},${f(y)} h${f(w - 2 * c)} l${f(c)},${f(h / 2)} l${f(-c)},${f(h / 2)} h${f(-(w - 2 * c))} l${f(-c)},${f(-h / 2)} z`;
    }
    case 'capsule': {
      const r = h / 2;
      return `M${f(x + r)},${f(y)} h${f(w - 2 * r)} a${f(r)},${f(r)} 0 0 1 0,${f(h)} h${f(-(w - 2 * r))} a${f(r)},${f(r)} 0 0 1 0,${f(-h)} z`;
    }
    case 'sphere':
      return `M${f(x)},0 a${f(w / 2)},${f(h / 2)} 0 1 0 ${f(w)},0 a${f(w / 2)},${f(h / 2)} 0 1 0 ${f(-w)},0 z`;
    case 'bar':
    case 'frame':
    case 'box':
    case 'plane':
      return `M${f(x)},${f(y)} h${f(w)} v${f(h)} h${f(-w)} z`;
    default: {
      const r = Math.min(8, h / 2);
      return `M${f(x + r)},${f(y)} h${f(w - 2 * r)} a${f(r)},${f(r)} 0 0 1 ${f(r)},${f(r)} v${f(h - 2 * r)} a${f(r)},${f(r)} 0 0 1 ${f(-r)},${f(r)} h${f(-(w - 2 * r))} a${f(r)},${f(r)} 0 0 1 ${f(-r)},${f(-r)} v${f(-(h - 2 * r))} a${f(r)},${f(r)} 0 0 1 ${f(r)},${f(-r)} z`;
    }
  }
}

/**
 * @param {PositionedScene} scene
 * @param {Theme} theme
 * @param {SvgOptions} opts
 * @param {(n: PositionedNode) => string} [colorOf]
 */
function renderBody(scene, theme, opts, colorOf) {
  const { project } = makeProjection(scene, opts);
  const parts = [];
  const labels = opts.labels ?? true;
  const items = new Set(['stack', 'queue', 'topic', 'bus', 'tree']);
  if (opts.layerPlanes ?? true) {
    for (const l of [...scene.layers].sort((a, b) => a.z - b.z)) {
      const p = project(l);
      parts.push(`<g class="sv-layer" data-id="${escapeXml(l.id)}"><rect x="${f(p.x - l.width / 2)}" y="${f(p.y - l.height / 2)}" width="${f(l.width)}" height="${f(l.height)}" rx="10" fill="${theme.layer.fill}" fill-opacity="${theme.layer.opacity}" stroke="${theme.layer.stroke}"/>`
        + (labels ? `<text x="${f(p.x - l.width / 2 + 8)}" y="${f(p.y - l.height / 2 + 14)}" fill="${theme.muted}" font-size="11">${escapeXml(l.label ?? l.id)}</text>` : '') + '</g>');
    }
  }
  for (const g of [...scene.groups].sort((a, b) => a.depthLevel - b.depthLevel)) {
    const p = project(g);
    parts.push(`<g class="sv-group" data-id="${escapeXml(g.id)}" transform="translate(${f(p.x)},${f(p.y)})"><title>${escapeXml(g.label ?? g.id)}</title>`
      + `<rect x="${f(-g.width / 2)}" y="${f(-g.height / 2)}" width="${f(g.width)}" height="${f(g.height)}" rx="8" fill="${g.style.color}" fill-opacity="${g.style.opacity ?? theme.group.opacity}" stroke="${theme.group.stroke}" stroke-dasharray="4 3"/>`
      + (labels && g.label ? `<text x="${f(-g.width / 2 + 8)}" y="${f(-g.height / 2 + 15)}" fill="${theme.text}" font-size="12" font-weight="600">${escapeXml(g.label)}</text>` : '')
      + '</g>');
  }
  for (const e of scene.edges) {
    const pts = e.points.map(project);
    const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${f(p.x)},${f(p.y)}`).join(' ');
    const marker = (opts.arrows ?? true) && e.style.arrow ? ` marker-end="url(#sv-arrow)"` : '';
    const markerStart = e.bidirectional ? ` marker-start="url(#sv-arrow-start)"` : '';
    parts.push(`<g class="sv-edge" data-id="${escapeXml(e.id)}" data-kind="${escapeXml(e.kind)}"><title>${escapeXml(`${e.modelFrom} → ${e.modelTo} (${e.kind})`)}</title>`
      + `<path d="${d}" fill="none" stroke="${e.style.color}" stroke-width="${f(e.style.width)}" stroke-opacity="${e.style.opacity ?? 1}"${e.style.dash ? ' stroke-dasharray="6 4"' : ''}${marker}${markerStart}/>`
      + (labels && e.label ? edgeLabel(pts, e.label, theme) : '') + '</g>');
  }
  for (const n of scene.nodes) {
    const p = project(n);
    const color = colorOf ? colorOf(n) : n.style.color;
    const textColor = luminance(color) > 0.55 ? '#0f172a' : '#ffffff';
    const hasItems = items.has(n.kind) && (n.items?.length ?? 0) > 0;
    let body = `<path class="sv-shape" d="${shapePath(n)}" fill="${color}" fill-opacity="${n.style.opacity ?? 1}" stroke="${n.style.stroke ?? 'rgba(0,0,0,0.25)'}"${n.style.dash ? ' stroke-dasharray="4 3"' : ''}/>`;
    if (n.longRunning) body += `<ellipse class="sv-pulse" cx="0" cy="0" rx="${f(n.width / 2 + 6)}" ry="${f(n.height / 2 + 6)}" fill="none" stroke="${color}" stroke-opacity="0.5" stroke-width="2"/>`;
    if (hasItems || n.kind === 'queue') {
      for (const it of n.items ?? []) {
        body += `<rect class="sv-item${it.ghost ? ' sv-ghost' : ''}" data-item="${escapeXml(it.id)}" x="${f(it.x - it.width / 2)}" y="${f(it.y - it.height / 2)}" width="${f(it.width)}" height="${f(it.height)}" rx="2" fill="${it.ghost ? 'none' : theme.item.fill}" stroke="${theme.item.stroke}" stroke-opacity="${it.ghost ? 0.35 : 0.9}"${it.ghost ? ' stroke-dasharray="2 2"' : ''}/>`;
        if (labels && it.label && !it.ghost && it.width >= 24) body += `<text x="${f(it.x)}" y="${f(it.y + 4)}" text-anchor="middle" font-size="10" fill="${theme.text}">${escapeXml(truncate(it.label, Math.floor(it.width / 6)))}</text>`;
      }
      for (const it of n.items ?? []) {
        if (it.parent) {
          const parent = n.items?.find((x) => x.id === it.parent);
          if (parent) body = `<line x1="${f(parent.x)}" y1="${f(parent.y)}" x2="${f(it.x)}" y2="${f(it.y)}" stroke="${theme.item.stroke}" stroke-opacity="0.6"/>` + body;
        }
      }
    }
    const labelY = hasItems || n.kind === 'queue' || n.kind === 'stack' || n.kind === 'tree' ? -n.height / 2 + 13 : 4;
    if (labels) body += `<text class="sv-label" x="0" y="${f(labelY)}" text-anchor="middle" font-size="12" fill="${textColor}">${escapeXml(truncate(n.label ?? n.id, Math.floor(n.width / 6.5)))}</text>`;
    if (labels && n.meta?.overflow > 0) body += `<text x="${f(n.width / 2 - 4)}" y="${f(n.height / 2 - 4)}" text-anchor="end" font-size="9" fill="${textColor}">+${n.meta.overflow}</text>`;
    if (labels && n.isGroup) body += `<text x="${f(n.width / 2 - 6)}" y="${f(-n.height / 2 + 12)}" text-anchor="end" font-size="10" fill="${textColor}">▸ ${n.meta?.children ?? ''}</text>`;
    parts.push(`<g class="sv-node" data-id="${escapeXml(n.id)}" data-kind="${escapeXml(n.kind)}" transform="translate(${f(p.x)},${f(p.y)})"${opts.interactive ? ' tabindex="0" role="button"' : ''}><title>${escapeXml(`${n.label ?? n.id} (${n.kind})`)}</title>${body}</g>`);
  }
  parts.push('<g class="sv-particles"></g>');
  return { body: parts.join('\n'), project };
}

/**
 * @param {{ x: number, y: number }[]} pts
 * @param {string} label
 * @param {Theme} theme
 */
function edgeLabel(pts, label, theme) {
  const mid = pts[Math.floor((pts.length - 1) / 2)];
  const next = pts[Math.min(pts.length - 1, Math.floor((pts.length - 1) / 2) + 1)];
  const x = (mid.x + next.x) / 2;
  const y = (mid.y + next.y) / 2;
  return `<text x="${f(x)}" y="${f(y - 4)}" text-anchor="middle" font-size="10" fill="${theme.muted}">${escapeXml(label)}</text>`;
}

/** @param {string} s @param {number} max */
function truncate(s, max) {
  if (max < 3) return '';
  return s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s;
}

/**
 * Accessible text summary of a scene (used in `<desc>` and for screen readers).
 * @param {PositionedScene} scene
 */
export function describeScene(scene) {
  const lines = [`${scene.nodes.length} nodes, ${scene.edges.length} edges, ${scene.layers.length} layers.`];
  for (const l of scene.layers) {
    const names = scene.nodes.filter((n) => n.layer === l.id).map((n) => `${n.label ?? n.id} (${n.kind})`);
    if (names.length) lines.push(`Layer ${l.label ?? l.id}: ${names.join(', ')}.`);
  }
  for (const e of scene.edges) lines.push(`${e.modelFrom} ${e.kind} ${e.modelTo}.`);
  return lines.join(' ');
}

/**
 * Render a scene to an SVG string (headless).
 * @param {PositionedScene} scene
 * @param {{ theme: Theme } & SvgOptions} options
 */
export function renderToString(scene, options) {
  const theme = options.theme;
  const opts = options;
  const { body, project } = renderBody(scene, theme, opts);
  const vb = computeViewBox(scene, project, opts.padding ?? 24);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(vb.x)} ${f(vb.y)} ${f(vb.width)} ${f(vb.height)}" width="${f(vb.width)}" height="${f(vb.height)}" class="systemviz${opts.className ? ` ${escapeXml(opts.className)}` : ''}" role="img" font-family="system-ui, sans-serif" style="background:${theme.background}">`
    + `<title>${escapeXml(opts.title ?? 'System visualization')}</title><desc>${escapeXml(describeScene(scene))}</desc>`
    + defs(theme) + body + '</svg>';
}

/** @param {Theme} theme */
function defs(theme) {
  return `<defs><marker id="sv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${theme.edge.color}"/></marker>`
    + `<marker id="sv-arrow-start" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${theme.edge.color}"/></marker></defs>`;
}

/**
 * Live SVG renderer factory for `createSystemViz({ renderer: svgRenderer() })`.
 * @param {SvgOptions} [options]
 * @returns {import('../viz.js').RendererFactory}
 */
export function svgRenderer(options = {}) {
  return (ctx) => new SvgRendererInstance(ctx, options);
}

/** @implements {RendererInstance} */
export class SvgRendererInstance {
  /**
   * @param {import('../viz.js').RendererContext} ctx
   * @param {SvgOptions} options
   */
  constructor(ctx, options) {
    this.id = 'svg';
    this.ctx = ctx;
    this.options = { interactive: true, transition: 400, ...options };
    this.theme = ctx.theme;
    /** @type {PositionedScene | null} */
    this.scene = null;
    /** @type {any} */
    this.domElement = null;
    /** @type {Map<string, any>} */
    this._nodeEls = new Map();
    /** @type {any[]} */
    this._particlePool = [];
    /** @type {Map<string, string>} */
    this._lastColors = new Map();
    this._project = (/** @type {{x:number,y:number,z?:number}} */ p) => ({ x: p.x, y: p.y });
    this._selected = null;
    const doc = ctx.container?.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
    this._doc = doc;
    if (ctx.container && doc) {
      const host = doc.createElement('div');
      host.className = 'systemviz-svg-host';
      host.style.cssText = 'width:100%;height:100%;overflow:auto;position:relative;';
      ctx.container.appendChild(host);
      this.domElement = host;
      if (this.options.interactive) {
        host.addEventListener('click', (e) => {
          const g = /** @type {HTMLElement} */ (e.target)?.closest?.('.sv-node');
          const id = g?.getAttribute('data-id') ?? null;
          ctx.viz.select(id);
        });
        host.addEventListener('pointermove', (e) => {
          const g = /** @type {HTMLElement} */ (e.target)?.closest?.('.sv-node');
          ctx.viz.hover(g?.getAttribute('data-id') ?? null);
        });
      }
    }
  }

  /** @param {Theme} theme */
  setTheme(theme) {
    this.theme = theme;
    if (this.scene) this.setScene(this.scene, { animate: false });
  }

  /**
   * @param {PositionedScene} scene
   * @param {{ animate?: boolean }} [opts]
   */
  setScene(scene, opts = {}) {
    this.scene = scene;
    if (!this.domElement) return;
    const { body, project } = renderBody(scene, this.theme, this.options);
    this._project = project;
    const vb = computeViewBox(scene, project, this.options.padding ?? 24);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${f(vb.x)} ${f(vb.y)} ${f(vb.width)} ${f(vb.height)}" width="${f(vb.width)}" height="${f(vb.height)}" class="systemviz" role="img" font-family="system-ui, sans-serif" style="background:${this.theme.background};display:block;max-width:100%;height:auto">`
      + `<title>${escapeXml(this.options.title ?? 'System visualization')}</title><desc>${escapeXml(describeScene(scene))}</desc>`
      + `<style>.sv-node,.sv-group{transition:transform ${opts.animate === false ? 0 : this.options.transition}ms ease-in-out}.sv-node:hover .sv-shape{filter:brightness(1.1)}.sv-selected .sv-shape{stroke:${this.theme.selection};stroke-width:3}</style>`
      + defs(this.theme) + body + '</svg>';
    // in-place update keeps CSS transitions when the element set is unchanged
    const existing = this.domElement.firstElementChild;
    const sameIds = existing && this._nodeEls.size === scene.nodes.length && scene.nodes.every((n) => this._nodeEls.has(n.id));
    if (sameIds && opts.animate !== false) {
      const tmp = this._doc.createElement('div');
      tmp.innerHTML = svg;
      const fresh = tmp.firstElementChild;
      existing.setAttribute('viewBox', fresh.getAttribute('viewBox'));
      existing.setAttribute('width', fresh.getAttribute('width'));
      existing.setAttribute('height', fresh.getAttribute('height'));
      for (const g of fresh.querySelectorAll('.sv-node')) {
        const old = this._nodeEls.get(g.getAttribute('data-id'));
        if (old) {
          old.setAttribute('transform', g.getAttribute('transform'));
          old.innerHTML = g.innerHTML;
        }
      }
      // edges, groups and layers are replaced wholesale
      for (const cls of ['sv-edge', 'sv-group', 'sv-layer']) {
        for (const el of [...existing.querySelectorAll(`.${cls}`)]) el.remove();
      }
      const firstNode = existing.querySelector('.sv-node');
      for (const el of [...fresh.querySelectorAll('.sv-layer, .sv-group, .sv-edge')]) existing.insertBefore(el, firstNode);
    } else {
      this.domElement.innerHTML = svg;
      this._nodeEls = new Map();
      for (const g of this.domElement.querySelectorAll('.sv-node')) this._nodeEls.set(g.getAttribute('data-id'), g);
      this._particlePool = [];
    }
    this._lastColors.clear();
    if (this._selected) this.select(this._selected);
  }

  /** @param {import('../traffic/engine.js').TrafficState} state */
  frame(state) {
    if (!this.domElement || !this.scene) return;
    const svg = this.domElement.firstElementChild;
    if (!svg) return;
    // particles
    let layer = svg.querySelector('.sv-particles');
    if (!layer) return;
    const ps = state.particles;
    while (this._particlePool.length < ps.length) {
      const c = this._doc.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('class', 'sv-particle');
      layer.appendChild(c);
      this._particlePool.push(c);
    }
    for (let i = 0; i < this._particlePool.length; i++) {
      const c = this._particlePool[i];
      const p = ps[i];
      if (!p) {
        if (c.getAttribute('display') !== 'none') c.setAttribute('display', 'none');
        continue;
      }
      const q = this._project(p.pos);
      c.setAttribute('cx', f(q.x));
      c.setAttribute('cy', f(q.y));
      c.setAttribute('r', f(p.size));
      c.setAttribute('fill', p.color);
      if (c.getAttribute('display') === 'none') c.removeAttribute('display');
    }
    // node heat colors
    const colorize = this.ctx.viz.hooks.colorizeNode ?? defaultColorizeNode;
    for (const n of this.scene.nodes) {
      const stats = state.nodeStats.get(n.id);
      if (!stats && !this._lastColors.has(n.id)) continue;
      const color = colorize(n, stats, this.theme);
      if (this._lastColors.get(n.id) === color) continue;
      this._lastColors.set(n.id, color);
      const el = this._nodeEls.get(n.id);
      el?.querySelector('.sv-shape')?.setAttribute('fill', color);
    }
    // pulse rings
    const pulse = 0.5 + 0.5 * Math.sin(state.now / 400);
    for (const el of svg.querySelectorAll('.sv-pulse')) el.setAttribute('stroke-opacity', f(0.15 + 0.5 * pulse));
  }

  /** @param {string | null} id */
  select(id) {
    this._selected = id;
    for (const [nid, el] of this._nodeEls) el.classList.toggle('sv-selected', nid === id);
  }

  fit() {
    // the SVG scales with its container; nothing to do
  }

  resize() {}

  /** @returns {string} */
  toString() {
    if (!this.scene) return '';
    return renderToString(this.scene, { theme: this.theme, ...this.options });
  }

  dispose() {
    this.domElement?.remove();
    this.domElement = null;
    this._nodeEls.clear();
    this._particlePool = [];
  }
}

export { boundsInfo };
