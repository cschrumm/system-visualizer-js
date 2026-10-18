// SPDX-License-Identifier: Apache-2.0
import {
  Scene,
  Group,
  Color,
  Matrix4,
  Vector3,
  Vector2,
  Quaternion,
  Euler,
  InstancedMesh,
  Mesh,
  BoxGeometry,
  CylinderGeometry,
  SphereGeometry,
  ConeGeometry,
  PlaneGeometry,
  RingGeometry,
  BufferGeometry,
  EdgesGeometry,
  Float32BufferAttribute,
  LineSegments,
  LineBasicMaterial,
  LineDashedMaterial,
  MeshLambertMaterial,
  MeshBasicMaterial,
  AmbientLight,
  DirectionalLight,
  OrthographicCamera,
  PerspectiveCamera,
  WebGLRenderer,
  Raycaster,
  CanvasTexture,
  Sprite,
  SpriteMaterial,
  DoubleSide,
  SRGBColorSpace,
} from 'three';
import { defaultColorizeNode } from '../traffic/engine.js';
import { boundsInfo } from '../layout/scene.js';
import { easeInOutCubic, clamp } from '../util/math.js';
import { luminance } from '../util/color.js';

/** @typedef {import('../viz.js').RendererInstance} RendererInstance */
/** @typedef {import('three').Object3D} Object3D */
/**
 * three.js renderer (WebGL by default). Nodes are drawn with one InstancedMesh
 * per shape, edges with merged line geometry, particles with one InstancedMesh,
 * labels with canvas sprites. No custom shaders are used, so a WebGPURenderer
 * can be injected through `createRenderer`.
 *
 * World mapping: scene (x, y, z) -> three (x, z_up = elevation, y). The
 * orthographic "read" camera looks straight down so the picture matches the
 * 2D layout; the perspective camera explores the stacked layer planes.
 *
 * @typedef {import('../layout/scene.js').PositionedScene} PositionedScene
 * @typedef {import('../layout/scene.js').PositionedNode} PositionedNode
 * @typedef {import('../theme.js').Theme} Theme
 */

/**
 * @typedef {object} ThreeOptions
 * @property {'orthographic' | 'perspective'} [camera]
 * @property {boolean | any} [controls]  true loads OrbitControls from three/addons; or pass a controls class
 * @property {(canvas: HTMLCanvasElement | undefined) => any} [createRenderer]  inject a custom renderer (e.g. WebGPURenderer)
 * @property {'sprite' | 'none' | ((node: PositionedNode, theme: Theme) => Object3D | null)} [labels]
 * @property {boolean} [layerPlanes]
 * @property {boolean} [arrows]
 * @property {boolean} [shadows]
 * @property {number} [pixelRatio]
 * @property {boolean} [antialias]
 * @property {boolean} [interactive]
 * @property {number} [maxParticles]
 * @property {boolean} [autoFit]
 * @property {number} [transition]  ms
 * @property {boolean} [alpha]
 */

const SHAPES = /** @type {const} */ (['box', 'rounded', 'cylinder', 'bar', 'sphere', 'plane', 'hexagon', 'capsule', 'frame']);

/**
 * @param {string} shape
 * @returns {BufferGeometry}
 */
function geometryFor(shape) {
  switch (shape) {
    case 'cylinder': return new CylinderGeometry(0.5, 0.5, 1, 24);
    case 'sphere': return new SphereGeometry(0.5, 16, 12);
    case 'hexagon': return new CylinderGeometry(0.5, 0.5, 1, 6);
    case 'capsule': return new CylinderGeometry(0.5, 0.5, 1, 20);
    case 'plane': return new BoxGeometry(1, 0.1, 1);
    default: return new BoxGeometry(1, 1, 1);
  }
}

/**
 * Canvas label sprite.
 * @param {string} text
 * @param {{ color: string, background?: string, font?: string, scale?: number }} opts
 */
export function makeLabelSprite(text, opts) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const font = opts.font ?? '600 24px system-ui, sans-serif';
  ctx.font = font;
  const metrics = ctx.measureText(text);
  const pad = 10;
  const w = Math.ceil(metrics.width + pad * 2);
  const h = 40;
  canvas.width = w;
  canvas.height = h;
  ctx.font = font;
  if (opts.background) {
    ctx.fillStyle = opts.background;
    ctx.beginPath();
    ctx.roundRect?.(0, 0, w, h, 8);
    if (!ctx.roundRect) ctx.rect(0, 0, w, h);
    ctx.fill();
  }
  ctx.fillStyle = opts.color;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, pad, h / 2);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const material = new SpriteMaterial({ map: texture, transparent: true, depthTest: false });
  const sprite = new Sprite(material);
  const scale = opts.scale ?? 0.5;
  sprite.scale.set(w * scale, h * scale, 1);
  sprite.renderOrder = 10;
  return sprite;
}

/**
 * Renderer factory for `createSystemViz({ renderer: threeRenderer() })`.
 * @param {ThreeOptions} [options]
 * @returns {import('../viz.js').RendererFactory}
 */
export function threeRenderer(options = {}) {
  return (ctx) => new ThreeRendererInstance(ctx, options);
}

/** @implements {RendererInstance} */
export class ThreeRendererInstance {
  /**
   * @param {import('../viz.js').RendererContext} ctx
   * @param {ThreeOptions} options
   */
  constructor(ctx, options) {
    this.id = 'three';
    this.ctx = ctx;
    this.theme = ctx.theme;
    /** @type {Required<Pick<ThreeOptions, 'camera' | 'labels' | 'layerPlanes' | 'arrows' | 'interactive' | 'maxParticles' | 'autoFit' | 'transition'>> & ThreeOptions} */
    this.options = {
      camera: 'orthographic',
      labels: 'sprite',
      layerPlanes: true,
      arrows: true,
      interactive: true,
      maxParticles: 5000,
      autoFit: true,
      transition: 400,
      ...options,
    };
    /** @type {PositionedScene | null} */
    this.scene = null;
    this.three = new Scene();
    this.three.background = new Color(this.theme.background);
    this.root = new Group();
    this.three.add(this.root);
    this.layerGroups = /** @type {Map<string, Group>} */ (new Map());
    this.layerMode = /** @type {'stacked' | 'exploded' | 'flat'} */ ('stacked');
    this.layerFactor = 1;
    /** @type {string | null} */
    this.isolated = null;
    /** @type {Map<string, number>} */
    this.layerOpacity = new Map();

    const width = ctx.container?.clientWidth || 800;
    const height = ctx.container?.clientHeight || 600;
    this.width = width;
    this.height = height;
    this.ortho = new OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, -5000, 5000);
    this.ortho.position.set(0, 1000, 0);
    this.ortho.up.set(0, 0, -1);
    this.ortho.lookAt(0, 0, 0);
    this.persp = new PerspectiveCamera(45, width / height, 1, 20000);
    this.persp.position.set(0, 900, 900);
    this.persp.lookAt(0, 0, 0);
    this.camera = this.options.camera === 'perspective' ? this.persp : this.ortho;

    this.three.add(new AmbientLight(0xffffff, 1.6));
    const sun = new DirectionalLight(0xffffff, 1.4);
    sun.position.set(300, 800, 400);
    this.three.add(sun);

    /** @type {any} */
    this.renderer = null;
    /** @type {HTMLCanvasElement | null} */
    this.domElement = null;
    if (ctx.container) {
      const create = this.options.createRenderer ?? ((canvas) => new WebGLRenderer({ canvas, antialias: this.options.antialias ?? true, alpha: this.options.alpha ?? false }));
      this.renderer = create(undefined);
      this.renderer.setPixelRatio?.(this.options.pixelRatio ?? (typeof devicePixelRatio === 'number' ? Math.min(2, devicePixelRatio) : 1));
      this.renderer.setSize?.(width, height, false);
      this.domElement = this.renderer.domElement;
      if (this.domElement) {
        this.domElement.style.width = '100%';
        this.domElement.style.height = '100%';
        this.domElement.style.display = 'block';
        ctx.container.appendChild(this.domElement);
      }
      if (typeof ResizeObserver !== 'undefined') {
        this._ro = new ResizeObserver(() => this.resize());
        this._ro.observe(ctx.container);
      }
      if (this.options.interactive && this.domElement) this._setupPicking(this.domElement);
      if (this.options.controls) this._setupControls();
    }

    // geometry pools
    /** @type {Map<string, BufferGeometry>} */
    this.geometries = new Map();
    for (const s of SHAPES) this.geometries.set(s, geometryFor(s));
    this.nodeMaterial = new MeshLambertMaterial({ color: 0xffffff });
    this.itemMaterial = new MeshLambertMaterial({ color: new Color(this.theme.item.fill) });
    this.ghostMaterial = new MeshBasicMaterial({ color: new Color(this.theme.item.stroke), transparent: true, opacity: 0.25 });
    this.particleGeometry = new SphereGeometry(1, 10, 8);
    this.particleMaterial = new MeshBasicMaterial({ color: 0xffffff });
    this.particles = new InstancedMesh(this.particleGeometry, this.particleMaterial, this.options.maxParticles);
    this.particles.count = 0;
    this.particles.frustumCulled = false;
    this.three.add(this.particles);
    this.arrowGeometry = new ConeGeometry(0.5, 1, 8);

    /** @type {{ mesh: InstancedMesh, ids: string[] }[]} */
    this.nodeMeshes = [];
    /** @type {Map<string, { mesh: InstancedMesh, index: number }>} */
    this.nodeIndex = new Map();
    /** @type {Map<string, Object3D>} */
    this.labelObjects = new Map();
    /** @type {Object3D[]} */
    this.disposables = [];
    /** @type {Map<string, string>} */
    this.lastColors = new Map();
    /** @type {Map<string, Mesh>} */
    this.pulseRings = new Map();
    this._tmpMatrix = new Matrix4();
    this._tmpPos = new Vector3();
    this._tmpQuat = new Quaternion();
    this._tmpScale = new Vector3();
    this._tmpColor = new Color();
    /** @type {{ from: Map<string, { x: number, y: number, z: number }>, start: number, duration: number } | null} */
    this._tween = null;
    this._selected = /** @type {string | null} */ (null);
    this._hovered = /** @type {string | null} */ (null);
    /** @type {Set<string>} nodes whose color must be recomputed even without traffic stats */
    this._recolor = new Set();
    this._fitRequested = false;
  }

  // ------------------------------------------------------------ mapping

  /** scene -> three position (x, elevation, y) */
  _pos(x, y, z, out = new Vector3()) {
    return out.set(x, this._elev(z), y);
  }

  /** @param {number} z */
  _elev(z) {
    if (this.layerMode === 'flat') return 0;
    return z * (this.layerMode === 'exploded' ? this.layerFactor : 1);
  }

  // ------------------------------------------------------------- scene

  /** @param {Theme} theme */
  setTheme(theme) {
    this.theme = theme;
    this.three.background = new Color(theme.background);
    this.itemMaterial.color.set(theme.item.fill);
    if (this.scene) this.setScene(this.scene, { animate: false });
  }

  /**
   * @param {PositionedScene} scene
   * @param {{ animate?: boolean }} [opts]
   */
  setScene(scene, opts = {}) {
    const prev = this.scene;
    this.scene = scene;
    const animate = (opts.animate ?? true) && this.options.transition > 0 && prev != null;
    if (animate) {
      /** @type {Map<string, { x: number, y: number, z: number }>} */
      const from = new Map();
      for (const n of prev?.nodes ?? []) from.set(n.id, { x: n.x, y: n.y, z: n.z });
      for (const g of prev?.groups ?? []) from.set(g.id, { x: g.x, y: g.y, z: g.z });
      this._tween = { from, start: -1, duration: this.options.transition };
    } else this._tween = null;
    this._build(scene);
    this.lastColors.clear();
    if (this.options.autoFit && (!prev || this._fitRequested)) {
      this.fit();
      this._fitRequested = false;
    }
    if (this._selected) this.select(this._selected);
  }

  /** @param {PositionedScene} scene */
  _build(scene) {
    this._clearRoot();
    const theme = this.theme;
    const byLayer = /** @type {Map<string, Group>} */ (new Map());
    for (const l of scene.layers) {
      const g = new Group();
      g.name = `layer:${l.id}`;
      g.userData.layerId = l.id;
      this.root.add(g);
      byLayer.set(l.id, g);
    }
    this.layerGroups = byLayer;
    const groupFor = (layerId) => byLayer.get(layerId) ?? this.root;

    // layer planes
    if (this.options.layerPlanes) {
      for (const l of scene.layers) {
        const geo = new PlaneGeometry(l.width, l.height);
        const mat = new MeshBasicMaterial({ color: new Color(theme.layer.fill), transparent: true, opacity: theme.layer.opacity, side: DoubleSide, depthWrite: false });
        const mesh = new Mesh(geo, mat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.copy(this._pos(l.x, l.y, l.z)).y -= 1;
        mesh.userData = { type: 'layer', id: l.id, base: { x: l.x, y: l.y, z: l.z } };
        groupFor(l.id).add(mesh);
        this.disposables.push(mesh);
        const edges = new LineSegments(new EdgesGeometry(geo), new LineBasicMaterial({ color: new Color(theme.layer.stroke), transparent: true, opacity: 0.8 }));
        edges.rotation.x = -Math.PI / 2;
        edges.position.copy(mesh.position);
        edges.userData = { type: 'layer-outline', id: l.id, base: { x: l.x, y: l.y, z: l.z } };
        groupFor(l.id).add(edges);
        this.disposables.push(edges);
        if (this.options.labels === 'sprite' && l.label) {
          const sprite = makeLabelSprite(l.label, { color: theme.muted, scale: 0.45 });
          if (sprite) {
            sprite.position.copy(this._pos(l.x - l.width / 2 + 40, l.y - l.height / 2 + 12, l.z)).y += 2;
            groupFor(l.id).add(sprite);
            this.disposables.push(sprite);
          }
        }
      }
    }

    // groups (translucent slabs with outline)
    for (const g of scene.groups) {
      const geo = new BoxGeometry(g.width, g.depth, g.height);
      const mat = new MeshBasicMaterial({ color: new Color(g.style.color), transparent: true, opacity: g.style.opacity ?? theme.group.opacity, depthWrite: false });
      const mesh = new Mesh(geo, mat);
      mesh.position.copy(this._pos(g.x, g.y, g.z)).y += g.depth / 2;
      mesh.userData = { type: 'group', id: g.id, base: { x: g.x, y: g.y, z: g.z }, lift: g.depth / 2 };
      groupFor(g.layer).add(mesh);
      this.disposables.push(mesh);
      const outline = new LineSegments(new EdgesGeometry(geo), new LineBasicMaterial({ color: new Color(theme.group.stroke), transparent: true, opacity: 0.6 }));
      outline.position.copy(mesh.position);
      outline.userData = { type: 'group-outline', id: g.id, base: { x: g.x, y: g.y, z: g.z }, lift: g.depth / 2 };
      groupFor(g.layer).add(outline);
      this.disposables.push(outline);
      if (g.label) this._addLabel(g.id, g.label, g.x - g.width / 2 + 10, g.y - g.height / 2 + 10, g.z, g.depth + 4, theme.text, groupFor(g.layer), 'left');
    }

    // nodes: one InstancedMesh per shape
    /** @type {Map<string, PositionedNode[]>} */
    const byShape = new Map();
    for (const n of scene.nodes) {
      const shape = SHAPES.includes(/** @type {any} */ (n.style.shape)) ? n.style.shape : 'box';
      if (!byShape.has(shape)) byShape.set(shape, []);
      /** @type {PositionedNode[]} */ (byShape.get(shape)).push(n);
    }
    this.nodeMeshes = [];
    this.nodeIndex = new Map();
    for (const [shape, nodes] of byShape) {
      const mesh = new InstancedMesh(/** @type {BufferGeometry} */ (this.geometries.get(shape)), this.nodeMaterial, nodes.length);
      mesh.userData = { type: 'nodes', shape };
      mesh.frustumCulled = false;
      nodes.forEach((n, i) => {
        this._setNodeMatrix(mesh, i, n, n.x, n.y, n.z);
        mesh.setColorAt(i, this._tmpColor.set(n.style.color));
        this.nodeIndex.set(n.id, { mesh, index: i });
      });
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.instanceMatrix.needsUpdate = true;
      this.root.add(mesh);
      this.nodeMeshes.push({ mesh, ids: nodes.map((n) => n.id) });
      this.disposables.push(mesh);
    }

    // items (queue slots, stack frames, tree nodes)
    const items = [];
    for (const n of scene.nodes) for (const it of n.items ?? []) items.push({ n, it });
    if (items.length) {
      const solid = items.filter((x) => !x.it.ghost);
      const ghosts = items.filter((x) => x.it.ghost);
      for (const [list, material] of [[solid, this.itemMaterial], [ghosts, this.ghostMaterial]]) {
        if (!list.length) continue;
        const mesh = new InstancedMesh(/** @type {BufferGeometry} */ (this.geometries.get('box')), /** @type {any} */ (material), list.length);
        mesh.frustumCulled = false;
        mesh.userData = { type: 'items', entries: list };
        list.forEach(({ n, it }, i) => {
          const p = this._pos(n.x + it.x, n.y + it.y, n.z);
          p.y += n.depth + (it.depth ?? 6) / 2 + 0.5;
          this._tmpMatrix.compose(p, this._tmpQuat.identity(), this._tmpScale.set(it.width, it.depth ?? 6, it.height));
          mesh.setMatrixAt(i, this._tmpMatrix);
        });
        mesh.instanceMatrix.needsUpdate = true;
        this.root.add(mesh);
        this.disposables.push(mesh);
      }
      // tree links
      const linkPos = [];
      for (const { n, it } of items) {
        if (!it.parent) continue;
        const parent = n.items?.find((x) => x.id === it.parent);
        if (!parent) continue;
        const a = this._pos(n.x + parent.x, n.y + parent.y, n.z);
        const b = this._pos(n.x + it.x, n.y + it.y, n.z);
        linkPos.push(a.x, a.y + n.depth + 1, a.z, b.x, b.y + n.depth + 1, b.z);
      }
      if (linkPos.length) {
        const geo = new BufferGeometry();
        geo.setAttribute('position', new Float32BufferAttribute(linkPos, 3));
        const lines = new LineSegments(geo, new LineBasicMaterial({ color: new Color(theme.item.stroke) }));
        this.root.add(lines);
        this.disposables.push(lines);
      }
    }

    // pulse rings for long-running services
    this.pulseRings = new Map();
    for (const n of scene.nodes) {
      if (!n.longRunning) continue;
      const ring = new Mesh(new RingGeometry(0.92, 1, 48), new MeshBasicMaterial({ color: new Color(n.style.color), transparent: true, opacity: 0.5, side: DoubleSide, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.copy(this._pos(n.x, n.y, n.z)).y += 1;
      ring.userData = { type: 'pulse', id: n.id, base: { x: n.x, y: n.y, z: n.z }, lift: 1, rx: n.width / 2 + 10, ry: n.height / 2 + 10 };
      ring.scale.set(n.width / 2 + 10, n.height / 2 + 10, 1);
      this.root.add(ring);
      this.pulseRings.set(n.id, ring);
      this.disposables.push(ring);
    }

    // edges
    this._buildEdges(scene);

    // labels
    this.labelObjects = new Map();
    if (this.options.labels !== 'none') {
      for (const n of scene.nodes) {
        const label = n.label ?? n.id;
        const color = luminance(n.style.color) > 0.55 ? '#0f172a' : '#ffffff';
        if (typeof this.options.labels === 'function') {
          const obj = this.options.labels(n, theme);
          if (obj) {
            obj.position.copy(this._pos(n.x, n.y, n.z)).y += n.depth + 2;
            obj.userData = { type: 'label', id: n.id, base: { x: n.x, y: n.y, z: n.z }, lift: n.depth + 2 };
            groupFor(n.layer).add(obj);
            this.labelObjects.set(n.id, obj);
            this.disposables.push(obj);
          }
        } else {
          const isPrimitive = (n.items?.length ?? 0) > 0 || n.kind === 'queue' || n.kind === 'stack' || n.kind === 'tree';
          const ly = isPrimitive ? n.y - n.height / 2 + 10 : n.y;
          this._addLabel(n.id, label, n.x, ly, n.z, n.depth + 2, isPrimitive ? theme.text : color, groupFor(n.layer), 'center');
        }
      }
    }
    this._applyLayerVisibility();
  }

  /**
   * @param {string} id @param {string} text @param {number} x @param {number} y @param {number} z @param {number} lift @param {string} color @param {Object3D} parent @param {'left'|'center'} align
   */
  _addLabel(id, text, x, y, z, lift, color, parent, align) {
    const sprite = makeLabelSprite(text, { color, scale: 0.42 });
    if (!sprite) return;
    if (align === 'left') sprite.center.set(0, 0.5);
    sprite.position.copy(this._pos(x, y, z)).y += lift;
    sprite.userData = { type: 'label', id, base: { x, y, z }, lift };
    parent.add(sprite);
    this.labelObjects.set(id, sprite);
    this.disposables.push(sprite);
  }

  /** @param {PositionedScene} scene */
  _buildEdges(scene) {
    const solid = [];
    const solidColors = [];
    const dashed = [];
    const dashedColors = [];
    const arrows = [];
    for (const e of scene.edges) {
      const pts = e.points.map((p) => this._pos(p.x, p.y, p.z));
      const c = this._tmpColor.set(e.style.color);
      const target = e.style.dash ? dashed : solid;
      const colors = e.style.dash ? dashedColors : solidColors;
      for (let i = 0; i + 1 < pts.length; i++) {
        target.push(pts[i].x, pts[i].y + 1, pts[i].z, pts[i + 1].x, pts[i + 1].y + 1, pts[i + 1].z);
        colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
      if (this.options.arrows && e.style.arrow && pts.length >= 2) {
        arrows.push({ a: pts[pts.length - 2], b: pts[pts.length - 1], color: e.style.color, size: 6 + e.style.width * 2 });
        if (e.bidirectional) arrows.push({ a: pts[1], b: pts[0], color: e.style.color, size: 6 + e.style.width * 2 });
      }
    }
    const make = (positions, colors, dash) => {
      if (!positions.length) return;
      const geo = new BufferGeometry();
      geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
      geo.setAttribute('color', new Float32BufferAttribute(colors, 3));
      const mat = dash
        ? new LineDashedMaterial({ vertexColors: true, dashSize: 6, gapSize: 4, transparent: true, opacity: this.theme.edge.opacity })
        : new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: this.theme.edge.opacity });
      const lines = new LineSegments(geo, mat);
      if (dash) lines.computeLineDistances();
      lines.frustumCulled = false;
      this.root.add(lines);
      this.disposables.push(lines);
    };
    make(solid, solidColors, false);
    make(dashed, dashedColors, true);
    if (arrows.length) {
      const mesh = new InstancedMesh(this.arrowGeometry, new MeshBasicMaterial({ color: 0xffffff }), arrows.length);
      mesh.frustumCulled = false;
      const up = new Vector3(0, 1, 0);
      const dir = new Vector3();
      arrows.forEach(({ a, b, color, size }, i) => {
        dir.subVectors(b, a).normalize();
        this._tmpQuat.setFromUnitVectors(up, dir);
        this._tmpPos.copy(b).addScaledVector(dir, -size / 2);
        this._tmpPos.y += 1;
        this._tmpMatrix.compose(this._tmpPos, this._tmpQuat, this._tmpScale.set(size, size, size));
        mesh.setMatrixAt(i, this._tmpMatrix);
        mesh.setColorAt(i, this._tmpColor.set(color));
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.root.add(mesh);
      this.disposables.push(mesh);
    }
  }

  /**
   * @param {InstancedMesh} mesh @param {number} i @param {PositionedNode} n @param {number} x @param {number} y @param {number} z
   */
  _setNodeMatrix(mesh, i, n, x, y, z) {
    const p = this._pos(x, y, z, this._tmpPos);
    p.y += n.depth / 2;
    const q = this._tmpQuat.identity();
    if (n.style.shape === 'capsule') q.setFromEuler(new Euler(0, 0, Math.PI / 2));
    const s = n.style.shape === 'capsule' ? this._tmpScale.set(n.height, n.width, n.depth) : this._tmpScale.set(n.width, n.depth, n.height);
    this._tmpMatrix.compose(p, q, s);
    mesh.setMatrixAt(i, this._tmpMatrix);
  }

  _clearRoot() {
    for (const obj of this.disposables) {
      obj.removeFromParent();
      const o = /** @type {any} */ (obj);
      if (o.geometry && !this.geometries.has(o.userData?.shape) && o.geometry !== this.arrowGeometry && o.geometry !== this.particleGeometry && !(o instanceof InstancedMesh && o.userData.type === 'nodes') && o.userData?.type !== 'items') o.geometry.dispose?.();
      if (o.material && o.material !== this.nodeMaterial && o.material !== this.itemMaterial && o.material !== this.ghostMaterial) {
        if (o.material.map) o.material.map.dispose?.();
        o.material.dispose?.();
      }
    }
    this.disposables = [];
    for (const g of this.layerGroups.values()) g.removeFromParent();
    this.layerGroups = new Map();
  }

  // -------------------------------------------------------------- frame

  /** @param {import('../traffic/engine.js').TrafficState} state */
  frame(state) {
    if (!this.scene) return;
    this._tick(state);
    this.controls?.update?.();
    this.renderer?.render?.(this.three, this.camera);
  }

  /** @param {import('../traffic/engine.js').TrafficState} state */
  _tick(state) {
    const scene = /** @type {PositionedScene} */ (this.scene);
    // transition
    if (this._tween) {
      if (this._tween.start < 0) this._tween.start = state.now;
      const t = clamp((state.now - this._tween.start) / this._tween.duration, 0, 1);
      const k = easeInOutCubic(t);
      for (const { mesh, ids } of this.nodeMeshes) {
        ids.forEach((id, i) => {
          const n = /** @type {PositionedNode} */ (scene.nodeById.get(id));
          const from = /** @type {any} */ (this._tween).from.get(id);
          if (!from) return;
          this._setNodeMatrix(mesh, i, n, from.x + (n.x - from.x) * k, from.y + (n.y - from.y) * k, from.z + (n.z - from.z) * k);
        });
        mesh.instanceMatrix.needsUpdate = true;
      }
      for (const obj of this.disposables) {
        const ud = obj.userData;
        if (!ud?.base || !ud.id) continue;
        const from = this._tween.from.get(ud.id);
        if (!from) continue;
        const el = scene.nodeById.get(ud.id) ?? scene.groupById.get(ud.id);
        if (!el) continue;
        const dx = el.x - (ud.type === 'label' && ud.base.x !== el.x ? el.x : ud.base.x);
        const dy = el.y - (ud.type === 'label' && ud.base.y !== el.y ? el.y : ud.base.y);
        const x = ud.base.x + (from.x - el.x) * (1 - k) + dx * 0;
        const y = ud.base.y + (from.y - el.y) * (1 - k) + dy * 0;
        const z = ud.base.z + (from.z - el.z) * (1 - k);
        obj.position.copy(this._pos(x, y, z)).y += ud.lift ?? 0;
      }
      if (t >= 1) this._tween = null;
    }
    // particles
    const ps = state.particles;
    const count = Math.min(ps.length, this.options.maxParticles);
    for (let i = 0; i < count; i++) {
      const p = ps[i];
      this._pos(p.pos.x, p.pos.y, p.pos.z, this._tmpPos).y += 4;
      this._tmpMatrix.compose(this._tmpPos, this._tmpQuat.identity(), this._tmpScale.set(p.size, p.size, p.size));
      this.particles.setMatrixAt(i, this._tmpMatrix);
      this.particles.setColorAt(i, this._tmpColor.set(p.color));
    }
    this.particles.count = count;
    this.particles.instanceMatrix.needsUpdate = true;
    if (this.particles.instanceColor) this.particles.instanceColor.needsUpdate = true;
    // heat colors
    const colorize = this.ctx.viz.hooks.colorizeNode ?? defaultColorizeNode;
    /** @type {Set<InstancedMesh>} */
    const touched = new Set();
    for (const n of scene.nodes) {
      const stats = state.nodeStats.get(n.id);
      if (!stats && !this.lastColors.has(n.id) && !this._recolor.has(n.id)) continue;
      this._recolor.delete(n.id);
      let color = colorize(n, stats, this.theme);
      if (n.id === this._selected) color = this.theme.selection;
      if (this.lastColors.get(n.id) === color) continue;
      this.lastColors.set(n.id, color);
      const ref = this.nodeIndex.get(n.id);
      if (!ref) continue;
      ref.mesh.setColorAt(ref.index, this._tmpColor.set(color));
      touched.add(ref.mesh);
    }
    for (const m of touched) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    // pulse
    const pulse = 0.5 + 0.5 * Math.sin(state.now / 400);
    for (const ring of this.pulseRings.values()) {
      /** @type {any} */ (ring.material).opacity = 0.15 + 0.5 * pulse;
      const s = 1 + pulse * 0.08;
      ring.scale.set(ring.userData.rx * s, ring.userData.ry * s, 1);
    }
  }

  // ------------------------------------------------------------- camera

  fit() {
    if (!this.scene) {
      this._fitRequested = true;
      return;
    }
    const b = boundsInfo(this.scene.bounds);
    const cx = b.cx;
    const cz = b.cy;
    const cy = this._elev(b.cz);
    const w = Math.max(1, b.width);
    const h = Math.max(1, b.height);
    const margin = 1.15;
    const aspect = this.width / this.height;
    let halfW = (w / 2) * margin;
    let halfH = (h / 2) * margin;
    if (halfW / halfH < aspect) halfW = halfH * aspect;
    else halfH = halfW / aspect;
    this.ortho.left = -halfW;
    this.ortho.right = halfW;
    this.ortho.top = halfH;
    this.ortho.bottom = -halfH;
    this.ortho.position.set(cx, cy + 2000, cz);
    this.ortho.lookAt(cx, cy, cz);
    this.ortho.updateProjectionMatrix();
    const radius = Math.max(w, h, (this.scene.bounds.maxZ - this.scene.bounds.minZ) * 1.2) * 0.7;
    const dist = radius / Math.tan((this.persp.fov * Math.PI) / 360) * margin;
    this.persp.position.set(cx, cy + dist * 0.75, cz + dist * 0.75);
    this.persp.lookAt(cx, cy, cz);
    if (this.controls) {
      this.controls.target?.set?.(cx, cy, cz);
      this.controls.update?.();
    }
  }

  resize() {
    const c = this.ctx.container;
    if (!c) return;
    const w = c.clientWidth || this.width;
    const h = c.clientHeight || this.height;
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.renderer?.setSize?.(w, h, false);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this.fit();
  }

  /** @param {'orthographic' | 'perspective'} kind */
  setCamera(kind) {
    this.camera = kind === 'perspective' ? this.persp : this.ortho;
    if (this.controls) this.controls.object = this.camera;
    this.fit();
  }

  async _setupControls() {
    let Controls = this.options.controls;
    if (Controls === true) {
      const mod = await import('three/addons/controls/OrbitControls.js');
      Controls = mod.OrbitControls;
    }
    if (!Controls || !this.domElement) return;
    this.controls = new Controls(this.camera, this.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.1;
  }

  // ------------------------------------------------------------ picking

  /** @param {HTMLCanvasElement} el */
  _setupPicking(el) {
    const ray = new Raycaster();
    const ndc = new Vector2();
    /** @param {PointerEvent} e */
    const pick = (e) => {
      const r = el.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, this.camera);
      const meshes = this.nodeMeshes.map((m) => m.mesh);
      const hits = ray.intersectObjects(meshes, false);
      if (!hits.length) return null;
      const hit = hits[0];
      const entry = this.nodeMeshes.find((m) => m.mesh === hit.object);
      return entry && hit.instanceId != null ? entry.ids[hit.instanceId] : null;
    };
    let last = 0;
    el.addEventListener('pointermove', (e) => {
      const now = performance.now();
      if (now - last < 40) return;
      last = now;
      const id = pick(e);
      if (id !== this._hovered) {
        this._hovered = id;
        el.style.cursor = id ? 'pointer' : '';
        this.ctx.viz.hover(id);
      }
    });
    el.addEventListener('click', (e) => this.ctx.viz.select(pick(e)));
  }

  /** @param {string | null} id */
  select(id) {
    const prev = this._selected;
    this._selected = id;
    for (const nid of [prev, id]) {
      if (!nid) continue;
      this.lastColors.delete(nid);
      this._recolor.add(nid);
    }
  }

  // ------------------------------------------------------------- layers

  /**
   * @param {'stacked' | 'exploded' | 'flat'} mode
   * @param {{ factor?: number }} [opts]
   */
  setLayerMode(mode, opts = {}) {
    this.layerMode = mode;
    this.layerFactor = opts.factor ?? 2;
    if (this.scene) this.setScene(this.scene, { animate: false });
    this.fit();
  }

  /** @param {string | null} id */
  isolateLayer(id) {
    this.isolated = id;
    this._applyLayerVisibility();
  }

  /** @param {string} id @param {number} opacity */
  fadeLayer(id, opacity) {
    this.layerOpacity.set(id, opacity);
    this._applyLayerVisibility();
  }

  _applyLayerVisibility() {
    for (const [id, g] of this.layerGroups) {
      g.visible = !this.isolated || this.isolated === id;
      const op = this.layerOpacity.get(id);
      g.traverse((o) => {
        const m = /** @type {any} */ (o).material;
        if (!m || op == null) return;
        m.transparent = true;
        m.opacity = op * (m.userData?.baseOpacity ?? 1);
      });
    }
    // node instances are not per layer; hide by scaling to zero when isolated
    if (this.scene) {
      for (const { mesh, ids } of this.nodeMeshes) {
        ids.forEach((id, i) => {
          const n = /** @type {PositionedNode} */ (this.scene?.nodeById.get(id));
          const hidden = this.isolated && n.layer !== this.isolated;
          if (hidden) {
            this._tmpMatrix.makeScale(0, 0, 0);
            mesh.setMatrixAt(i, this._tmpMatrix);
          } else this._setNodeMatrix(mesh, i, n, n.x, n.y, n.z);
        });
        mesh.instanceMatrix.needsUpdate = true;
      }
    }
  }

  dispose() {
    this._ro?.disconnect();
    this._clearRoot();
    for (const g of this.geometries.values()) g.dispose();
    this.particleGeometry.dispose();
    this.arrowGeometry.dispose();
    this.nodeMaterial.dispose();
    this.itemMaterial.dispose();
    this.ghostMaterial.dispose();
    this.particleMaterial.dispose();
    this.controls?.dispose?.();
    this.renderer?.dispose?.();
    this.domElement?.remove();
    this.domElement = null;
    this.scene = null;
  }
}
