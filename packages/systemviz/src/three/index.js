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
  ShadowMaterial,
  TubeGeometry,
  CurvePath,
  LineCurve3,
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
import { resolveAdvanced } from '../model/advanced.js';
import { createLight, createMaterial, shadowMapType } from './advanced.js';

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
 * @property {boolean} [pan]  let the controls pan (right drag). Off by default, so the camera always swivels around
 *   the scene origin (0, 0) or the picked node
 * @property {(canvas: HTMLCanvasElement | undefined) => any} [createRenderer]  inject a custom renderer (e.g. WebGPURenderer)
 * @property {'sprite' | 'none' | ((node: PositionedNode, theme: Theme) => Object3D | null)} [labels]
 * @property {boolean} [layerPlanes]
 * @property {boolean} [arrows]
 * @property {boolean} [shadows]  overrides the model's `advanced.shadow.enabled`
 * @property {number} [pixelRatio]
 * @property {boolean} [antialias]
 * @property {boolean} [interactive]
 * @property {boolean} [picking]  click flies the camera to a node, Escape goes back; defaults to the model's `view.picking`
 * @property {number} [maxParticles]
 * @property {boolean} [autoFit]
 * @property {number} [transition]  ms
 * @property {boolean} [alpha]
 */

/** @type {ThreeRendererInstance | null} the renderer Escape applies to when several share a page */
let lastPicked = null;
/** @type {Promise<void> | null} loading the RectAreaLight tables (once per page) */
let rectAreaReady = null;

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

    /** lights built from `model.advanced` (see `_applyAdvanced`) */
    this.lights = new Group();
    this.lights.name = 'lights';
    this.three.add(this.lights);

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
    /** @type {{ id: string, x: number, y: number, z: number, world?: Vector3 }[]} pick history, last entry is the focused node */
    this.picks = [];
    /** true once the user orbits, pans or zooms (or picks): from then on resizes, layer and camera switches keep the view */
    this._userMoved = false;
    /** @type {Map<any, Vector3>} look-at point of each camera when it was switched away from */
    this._savedTargets = new Map();
    /** point the camera looks at (OrbitControls' target when controls are on) */
    this._camTarget = new Vector3();
    /** @type {{ camera: any, fromPos: Vector3, toPos: Vector3, fromTarget: Vector3, toTarget: Vector3, fromZoom: number, toZoom: number, start: number, duration: number } | null} */
    this._camTween = null;
    /** @type {Map<string, import('three').Material>} named materials from `model.advanced.materials` */
    this.materials = new Map();
    /** @type {import('three').Material} the first named material, else the built-in Lambert one */
    this.defaultMaterial = this.nodeMaterial;
    this.advanced = resolveAdvanced(undefined);
    /** @type {string | null} */
    this._advancedKey = null;
    this._applyAdvanced();
  }

  // ---------------------------------------------------------- advanced

  /** Whether shadows are on: the `shadows` option, else the model's `advanced.shadow.enabled`. */
  get shadows() {
    return this.options.shadows ?? Boolean(this.advanced.shadow.enabled);
  }

  /** Rebuild lights, named materials and shadow settings when `model.advanced` changed. */
  _applyAdvanced() {
    const raw = this.ctx.viz?.graph?.meta?.advanced;
    const key = JSON.stringify(raw ?? null);
    if (key === this._advancedKey) return;
    this._advancedKey = key;
    const adv = resolveAdvanced(raw);
    this.advanced = adv;
    for (const obj of [...this.lights.children]) {
      obj.removeFromParent();
      /** @type {any} */ (obj).dispose?.();
    }
    for (const m of this.materials.values()) m.dispose();
    this.materials = new Map(adv.materials.map((spec) => [spec.name, createMaterial(spec)]));
    this.defaultMaterial = this.materials.values().next().value ?? this.nodeMaterial;
    const shadows = this.shadows;
    for (const spec of adv.lights) {
      const light = /** @type {any} */ (createLight(spec));
      if (shadows && spec.castShadow && light.shadow) {
        light.castShadow = true;
        light.shadow.mapSize.set(adv.shadow.mapSize, adv.shadow.mapSize);
        light.shadow.bias = adv.shadow.bias;
        light.shadow.normalBias = adv.shadow.normalBias;
        light.shadow.radius = adv.shadow.radius;
      }
      this.lights.add(light);
      if (light.target) this.lights.add(light.target);
    }
    if (adv.lights.some((l) => l.type === 'RectAreaLight')) this._initRectAreaLights();
    if (this.renderer?.shadowMap) {
      this.renderer.shadowMap.enabled = shadows;
      this.renderer.shadowMap.type = shadowMapType(adv.shadow.type);
    }
    // compiled programs depend on the lights and the shadow setup
    for (const m of [this.nodeMaterial, this.itemMaterial, ...this.materials.values()]) m.needsUpdate = true;
  }

  /**
   * Standard and physical materials need the area-light lookup tables from
   * three/addons (WebGL only); loaded once, the first time a RectAreaLight appears.
   */
  _initRectAreaLights() {
    if (rectAreaReady || !this.renderer?.isWebGLRenderer) return;
    rectAreaReady = import('three/addons/lights/RectAreaLightUniformsLib.js')
      .then((mod) => {
        mod.RectAreaLightUniformsLib.init();
        for (const m of this.materials.values()) m.needsUpdate = true;
      })
      .catch(() => {});
  }

  /**
   * Named material of a node or edge (`material=` on the element or in its style).
   * @param {{ data?: any, style?: Record<string, any> }} el
   */
  _materialFor(el) {
    const name = el.data?.material ?? el.style?.material;
    return name ? this.materials.get(name) : undefined;
  }

  /** Put each light at its anchor (the `at` element, else the scene center) plus its x/y/z offset. */
  _placeLights() {
    const scene = this.scene;
    if (!scene) return;
    const b = boundsInfo(scene.bounds);
    const radius = Math.max(b.width, b.height, scene.bounds.maxZ - scene.bounds.minZ) * 0.75 + 50;
    for (const obj of this.lights.children) {
      const light = /** @type {any} */ (obj);
      const spec = light.userData.spec;
      // ambient and hemisphere lights have no position (a hemisphere light's position is its up direction)
      if (!spec || light.isAmbientLight || light.isHemisphereLight || light.isLightProbe) continue;
      const anchor = (spec.at && (scene.nodeById.get(spec.at) ?? scene.groupById.get(spec.at))) || { x: b.cx, y: b.cy, z: b.cz };
      const target = this._pos(anchor.x, anchor.y, anchor.z);
      light.position.copy(target).add(new Vector3(spec.x ?? 0, spec.z ?? 0, spec.y ?? 0));
      if (light.target) {
        light.target.position.copy(target);
        light.target.updateMatrixWorld();
      }
      // area lights have no target object; they face their anchor
      if (light.isRectAreaLight && !light.position.equals(target)) light.lookAt(target);
      if (!light.castShadow) continue;
      const cam = light.shadow.camera;
      const dist = light.position.distanceTo(target);
      if (light.isDirectionalLight) {
        cam.left = -radius;
        cam.right = radius;
        cam.top = radius;
        cam.bottom = -radius;
      }
      cam.near = 1;
      cam.far = dist + radius * 2;
      cam.updateProjectionMatrix();
    }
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
    this._applyAdvanced();
    this._build(scene);
    this._placeLights();
    this.lastColors.clear();
    if (this.options.autoFit && (!prev || this._fitRequested)) {
      this.fit();
      this._fitRequested = false;
    }
    if (this._selected) this.select(this._selected);
    // the focused node may have moved: follow it, keeping the user's angle and distance
    this._followPick(animate);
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

    // shadow catchers: layer planes use MeshBasicMaterial, which cannot show shadows
    const shadow = this.advanced.shadow;
    if (this.shadows && shadow.receivers !== 'none') {
      const b = boundsInfo(scene.bounds);
      const planes = shadow.receivers === 'ground' || !scene.layers.length
        ? [{ id: null, x: b.cx, y: b.cy, z: scene.bounds.minZ, width: b.width * 1.5 + 200, height: b.height * 1.5 + 200 }]
        : scene.layers;
      for (const l of planes) {
        const mesh = new Mesh(new PlaneGeometry(l.width, l.height), new ShadowMaterial({ opacity: shadow.opacity, depthWrite: false }));
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.copy(this._pos(l.x, l.y, l.z)).y -= 0.5;
        mesh.receiveShadow = true;
        mesh.userData = { type: 'shadow', id: l.id, base: { x: l.x, y: l.y, z: l.z } };
        (l.id ? groupFor(l.id) : this.root).add(mesh);
        this.disposables.push(mesh);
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

    // nodes: one InstancedMesh per shape and material
    /** @type {Map<string, { shape: string, material: import('three').Material, nodes: PositionedNode[] }>} */
    const byShape = new Map();
    for (const n of scene.nodes) {
      const shape = SHAPES.includes(/** @type {any} */ (n.style.shape)) ? n.style.shape : 'box';
      const material = this._materialFor(n) ?? this.defaultMaterial;
      const key = `${shape}|${material.uuid}`;
      if (!byShape.has(key)) byShape.set(key, { shape, material, nodes: [] });
      /** @type {any} */ (byShape.get(key)).nodes.push(n);
    }
    this.nodeMeshes = [];
    this.nodeIndex = new Map();
    const shadows = this.shadows;
    for (const { shape, material, nodes } of byShape.values()) {
      const mesh = new InstancedMesh(/** @type {BufferGeometry} */ (this.geometries.get(shape)), material, nodes.length);
      mesh.userData = { type: 'nodes', shape };
      mesh.frustumCulled = false;
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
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
      // upright items stand on the base box: the lowest item edge of each node rests on its top face
      /** @type {Map<string, number>} */
      const floor = new Map();
      for (const { n, it } of items) if (this._isUpright(n)) floor.set(n.id, Math.max(floor.get(n.id) ?? -Infinity, it.y + it.height / 2));
      for (const [list, material] of [[solid, this.itemMaterial], [ghosts, this.ghostMaterial]]) {
        if (!list.length) continue;
        const mesh = new InstancedMesh(/** @type {BufferGeometry} */ (this.geometries.get('box')), /** @type {any} */ (material), list.length);
        mesh.frustumCulled = false;
        mesh.userData = { type: 'items', entries: list };
        list.forEach(({ n, it }, i) => {
          const d = it.depth ?? 6;
          if (this._isUpright(n)) {
            // at a right angle to the base: the micro layout's y axis becomes height above the base box
            const p = this._pos(n.x + it.x, n.y, n.z);
            p.y += n.depth + (/** @type {number} */ (floor.get(n.id)) - it.y) + 0.5;
            this._tmpMatrix.compose(p, this._tmpQuat.identity(), this._tmpScale.set(it.width, it.height, d));
          } else {
            const p = this._pos(n.x + it.x, n.y + it.y, n.z);
            p.y += n.depth + d / 2 + 0.5;
            this._tmpMatrix.compose(p, this._tmpQuat.identity(), this._tmpScale.set(it.width, d, it.height));
          }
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
      const material = this._materialFor(e);
      if (material && pts.length >= 2) this._addTube(e, pts, material);
      if (this.options.arrows && e.style.arrow && pts.length >= 2) {
        arrows.push({ a: pts[pts.length - 2], b: pts[pts.length - 1], color: e.style.color, size: 6 + e.style.width * 2 });
        if (e.bidirectional) arrows.push({ a: pts[1], b: pts[0], color: e.style.color, size: 6 + e.style.width * 2 });
      }
      if (material) continue;
      const c = this._tmpColor.set(e.style.color);
      const target = e.style.dash ? dashed : solid;
      const colors = e.style.dash ? dashedColors : solidColors;
      for (let i = 0; i + 1 < pts.length; i++) {
        target.push(pts[i].x, pts[i].y + 1, pts[i].z, pts[i + 1].x, pts[i + 1].y + 1, pts[i + 1].z);
        colors.push(c.r, c.g, c.b, c.r, c.g, c.b);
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
   * Edge with a named material: a tube along its points, since lit materials cannot shade lines.
   * The material is cloned and its color multiplied by the edge color.
   * @param {import('../layout/scene.js').PositionedEdge} e @param {Vector3[]} pts @param {import('three').Material} material
   */
  _addTube(e, pts, material) {
    const radius = Math.max(1, e.style.width);
    const path = new CurvePath();
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i].clone();
      const b = pts[i + 1].clone();
      a.y += radius + 1;
      b.y += radius + 1;
      if (a.distanceToSquared(b) > 1e-6) path.add(new LineCurve3(a, b));
    }
    if (!path.curves.length) return;
    const geo = new TubeGeometry(/** @type {any} */ (path), Math.max(8, path.curves.length * 12), radius, 8, false);
    const mat = /** @type {any} */ (material.clone());
    mat.color?.multiply(this._tmpColor.set(e.style.color));
    const mesh = new Mesh(geo, mat);
    mesh.castShadow = this.shadows;
    mesh.receiveShadow = this.shadows;
    mesh.userData = { type: 'edge-tube', id: e.id };
    this.root.add(mesh);
    this.disposables.push(mesh);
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

  /**
   * Whether a node's items (queue slots, stack frames) stand at a right angle on
   * top of its base box: an `orthogonal` queue or stack, and only under the
   * perspective camera (the top view would show just their edges). The base box
   * itself always lies on the layer plane.
   * @param {PositionedNode} n
   */
  _isUpright(n) {
    return Boolean(n.orthogonal) && this.camera === this.persp;
  }

  /** @param {import('three').Material} m  materials owned by the renderer, not by one mesh */
  _isShared(m) {
    return m === this.nodeMaterial || m === this.itemMaterial || m === this.ghostMaterial || this.materials.get(m.name) === m;
  }

  _clearRoot() {
    for (const obj of this.disposables) {
      obj.removeFromParent();
      const o = /** @type {any} */ (obj);
      if (o.geometry && !this.geometries.has(o.userData?.shape) && o.geometry !== this.arrowGeometry && o.geometry !== this.particleGeometry && !(o instanceof InstancedMesh && o.userData.type === 'nodes') && o.userData?.type !== 'items') o.geometry.dispose?.();
      if (o.material && !this._isShared(o.material)) {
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
    this._tickCamera(state.now);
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

  /** Frame the whole scene with both cameras; also forgets the user's own view. */
  fit() {
    if (!this.scene) {
      this._fitRequested = true;
      return;
    }
    this._userMoved = false;
    this._savedTargets.clear();
    // the top view is centered on the origin, so it spans the farther side of the scene each way
    const bounds = this.scene.bounds;
    const margin = 1.15;
    const aspect = this.width / this.height;
    let halfW = Math.max(0.5, Math.abs(bounds.minX), Math.abs(bounds.maxX)) * margin;
    let halfH = Math.max(0.5, Math.abs(bounds.minY), Math.abs(bounds.maxY)) * margin;
    if (halfW / halfH < aspect) halfW = halfH * aspect;
    else halfH = halfW / aspect;
    this.ortho.left = -halfW;
    this.ortho.right = halfW;
    this.ortho.top = halfH;
    this.ortho.bottom = -halfH;
    this._camTween = null;
    const home = this._homeView();
    this._applyView(this.ortho, home.target, home.ortho, 1);
    this._applyView(this.persp, home.target, home.persp, this.persp.zoom);
  }

  /**
   * Camera positions of the fitted overview (the frustum is set by `fit()`). Both
   * cameras look at the scene origin (0, 0), at the middle height of the layers.
   */
  _homeView() {
    const b = boundsInfo(/** @type {PositionedScene} */ (this.scene).bounds);
    const target = this._pos(0, 0, b.cz);
    const margin = 1.15;
    const bounds = /** @type {PositionedScene} */ (this.scene).bounds;
    // the perspective camera looks down at 45 degrees from the front: back it off
    // until every corner of the scene's box (node tops included) is in view
    const tan = Math.tan((this.persp.fov * Math.PI) / 360);
    const aspect = this.width / this.height || 1;
    const dir = new Vector3(0, Math.SQRT1_2, Math.SQRT1_2);
    const up = new Vector3(0, Math.SQRT1_2, -Math.SQRT1_2);
    const corner = new Vector3();
    let dist = 1;
    for (const x of [bounds.minX, bounds.maxX]) {
      for (const y of [bounds.minY, bounds.maxY]) {
        for (const e of [this._elev(bounds.minZ), this._elev(bounds.maxZ) + 60]) {
          corner.set(x, e, y).sub(target);
          const ahead = corner.dot(dir);
          dist = Math.max(dist, ahead + (Math.abs(corner.x) * margin) / (tan * aspect), ahead + (Math.abs(corner.dot(up)) * margin) / tan);
        }
      }
    }
    const offset = dist * Math.SQRT1_2;
    return {
      target,
      ortho: target.clone().add(new Vector3(0, 2000, 0)),
      persp: target.clone().add(new Vector3(0, offset, offset)),
    };
  }

  /**
   * @param {any} camera
   * @param {Vector3} target
   * @param {Vector3} position
   * @param {number} zoom
   */
  _applyView(camera, target, position, zoom) {
    camera.position.copy(position);
    camera.zoom = zoom;
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    if (camera !== this.camera) {
      this._savedTargets.set(camera, target.clone());
      return;
    }
    this._camTarget.copy(target);
    if (this.controls) {
      this.controls.target?.copy?.(target);
      this.controls.update?.();
    }
  }

  /**
   * Move the active camera to a view, animated over `transition` ms.
   * @param {Vector3} target
   * @param {Vector3} position
   * @param {number} zoom
   * @param {boolean} [animate]
   */
  _moveCamera(target, position, zoom, animate = true) {
    const camera = this.camera;
    if (!animate || this.options.transition <= 0) {
      this._camTween = null;
      this._applyView(camera, target, position, zoom);
      return;
    }
    this._camTween = {
      camera,
      fromPos: camera.position.clone(),
      toPos: position.clone(),
      fromTarget: (this.controls?.target ?? this._camTarget).clone(),
      toTarget: target.clone(),
      fromZoom: camera.zoom,
      toZoom: zoom,
      start: -1,
      duration: this.options.transition,
    };
  }

  /** @param {number} now */
  _tickCamera(now) {
    const tw = this._camTween;
    if (!tw) return;
    if (tw.camera !== this.camera) {
      this._camTween = null;
      return;
    }
    if (tw.start < 0) tw.start = now;
    const t = clamp((now - tw.start) / tw.duration, 0, 1);
    const k = easeInOutCubic(t);
    const target = tw.fromTarget.clone().lerp(tw.toTarget, k);
    const pos = tw.fromPos.clone().lerp(tw.toPos, k);
    this._applyView(tw.camera, target, pos, tw.fromZoom + (tw.toZoom - tw.fromZoom) * k);
    if (t >= 1) this._camTween = null;
  }

  /**
   * Point the active camera at a picked node: the top view centers and zooms
   * on it, the perspective camera keeps its viewing direction and moves closer.
   * @param {{ id: string, x: number, y: number, z: number, world?: Vector3 }} pick
   * @param {boolean} [animate]
   */
  _focusCamera(pick, animate = true) {
    if (!this.scene) return;
    const n = this.scene.nodeById.get(pick.id) ?? this.scene.groupById.get(pick.id);
    if (n) Object.assign(pick, { x: n.x, y: n.y, z: n.z });
    const size = Math.max(n?.width ?? 0, n?.height ?? 0, 40);
    const extent = size * 4;
    const target = this._pos(pick.x, pick.y, pick.z);
    pick.world = target.clone();
    if (this.camera === this.ortho) {
      const zoom = Math.max(1, Math.min(this.ortho.right - this.ortho.left, this.ortho.top - this.ortho.bottom) / extent);
      this._moveCamera(target, target.clone().add(new Vector3(0, 2000, 0)), zoom, animate);
      return;
    }
    const dir = this.persp.position.clone().sub(this.controls?.target ?? this._camTarget);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0.75, 0.75);
    const dist = extent / 2 / Math.tan((this.persp.fov * Math.PI) / 360);
    this._moveCamera(target, target.clone().add(dir.normalize().multiplyScalar(dist)), this.persp.zoom, animate);
  }

  /**
   * After a relayout or a layer change, shift the camera by however far the
   * focused node moved. Orbit angle, distance and zoom stay as the user left them,
   * and nothing moves when the node stayed put (live updates rebuild the scene often).
   * @param {boolean} [animate]
   */
  _followPick(animate = false) {
    const pick = this.picks[this.picks.length - 1];
    if (!pick || !this.scene) return;
    const n = this.scene.nodeById.get(pick.id) ?? this.scene.groupById.get(pick.id);
    if (!n) return;
    Object.assign(pick, { x: n.x, y: n.y, z: n.z });
    const now = this._pos(n.x, n.y, n.z);
    if (!pick.world) {
      pick.world = now;
      return;
    }
    const delta = now.clone().sub(pick.world);
    pick.world = now;
    if (delta.lengthSq() < 1e-6) return;
    const tw = this._camTween;
    if (tw && tw.camera === this.camera) {
      // still flying there: retarget the flight
      tw.toPos.add(delta);
      tw.toTarget.add(delta);
      return;
    }
    const target = (this.controls?.target ?? this._camTarget).clone().add(delta);
    this._moveCamera(target, this.camera.position.clone().add(delta), this.camera.zoom, animate);
  }

  /** Fly back to the fitted overview. */
  _homeCamera() {
    if (!this.scene) return;
    const home = this._homeView();
    this._moveCamera(home.target, this.camera === this.ortho ? home.ortho : home.persp, this.camera === this.ortho ? 1 : this.persp.zoom);
  }

  /**
   * Focus a node and push it onto the pick list.
   * @param {string} id
   * @returns {string[]} the pick list (ids)
   */
  pushPick(id) {
    const n = this.scene?.nodeById.get(id) ?? this.scene?.groupById.get(id);
    if (!n) return this.picks.map((p) => p.id);
    if (this.picks[this.picks.length - 1]?.id !== id) this.picks.push({ id, x: n.x, y: n.y, z: n.z });
    lastPicked = this;
    this._userMoved = true;
    this._focusCamera(this.picks[this.picks.length - 1]);
    return this.picks.map((p) => p.id);
  }

  /**
   * Drop the last pick and return to the previous one (or the overview).
   * @returns {string[]} the pick list (ids)
   */
  popPick() {
    this.picks.pop();
    const prev = this.picks[this.picks.length - 1];
    if (prev) this._focusCamera(prev);
    else {
      this._userMoved = false;
      this._homeCamera();
    }
    return this.picks.map((p) => p.id);
  }

  /** Clear the pick list and return to the overview. */
  clearPicks() {
    this.picks.length = 0;
    this._userMoved = false;
    this._homeCamera();
    return [];
  }

  /** Whether click-to-focus / Escape-to-go-back is on. */
  get picking() {
    return this.options.picking ?? Boolean(this.ctx.viz?.graph?.meta?.view?.picking);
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
    if (!this._userMoved) {
      this.fit();
      return;
    }
    // keep the user's view: the top view keeps its vertical extent and widens or narrows
    const halfH = (this.ortho.top - this.ortho.bottom) / 2;
    this.ortho.left = -halfH * (w / h);
    this.ortho.right = halfH * (w / h);
    this.ortho.updateProjectionMatrix();
  }

  /** @param {'orthographic' | 'perspective'} kind */
  setCamera(kind) {
    const next = kind === 'perspective' ? this.persp : this.ortho;
    if (next === this.camera) return;
    // each camera keeps its own view: remember where this one looks, restore the other's
    this._savedTargets.set(this.camera, (this.controls?.target ?? this._camTarget).clone());
    this._camTween = null;
    this.camera = next;
    if (this.controls) this.controls.object = next;
    // orthogonal queue and stack items stand up only in the perspective view
    if (this.scene?.nodes.some((n) => n.orthogonal)) this.setScene(this.scene, { animate: false });
    if (!this.scene) return;
    const saved = this._savedTargets.get(next);
    if (!saved) {
      this.fit();
      return;
    }
    this._applyView(next, saved, next.position.clone(), next.zoom);
    // a node picked with the other camera: look at it from this one too
    const pick = this.picks[this.picks.length - 1];
    if (pick?.world && pick.world.distanceToSquared(saved) > 1e-6) this._focusCamera(pick, false);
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
    // the controls swivel around the point the camera looks at (the origin or the pick);
    // panning would move that point, so it is opt-in
    this.controls.enablePan = Boolean(this.options.pan);
    // the controls load asynchronously: the scene may already be framed, so pivot on that view
    if (this._camTarget) {
      this.controls.target?.copy?.(this._camTarget);
      this.controls.update?.();
    }
    // the user takes over: cancel fly-tos and keep their view from now on
    this.controls.addEventListener?.('start', () => {
      this._userMoved = true;
      this._camTween = null;
    });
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
    // a click that ends an orbit drag must not fly the camera
    let down = { x: 0, y: 0 };
    el.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY };
    });
    el.addEventListener('click', (e) => {
      const id = pick(e);
      this.ctx.viz.select(id);
      const dragged = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4;
      if (id && !dragged && this.picking) this.ctx.viz.focus(id);
    });
    const win = el.ownerDocument?.defaultView;
    if (!win) return;
    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || lastPicked !== this || !this.picking || !this.picks.length) return;
      const t = /** @type {any} */ (e.target);
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName ?? ''))) return;
      e.preventDefault();
      this.ctx.viz.unfocus();
    };
    win.addEventListener('keydown', onKey);
    this._removeKeyListener = () => win.removeEventListener('keydown', onKey);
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
    if (!this._userMoved) this.fit();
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
    this._removeKeyListener?.();
    if (lastPicked === this) lastPicked = null;
    this._clearRoot();
    for (const g of this.geometries.values()) g.dispose();
    this.particleGeometry.dispose();
    this.arrowGeometry.dispose();
    this.nodeMaterial.dispose();
    this.itemMaterial.dispose();
    this.ghostMaterial.dispose();
    this.particleMaterial.dispose();
    for (const m of this.materials.values()) m.dispose();
    for (const obj of [...this.lights.children]) /** @type {any} */ (obj).dispose?.();
    this.controls?.dispose?.();
    this.renderer?.dispose?.();
    this.domElement?.remove();
    this.domElement = null;
    this.scene = null;
  }
}
