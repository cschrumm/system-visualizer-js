// SPDX-License-Identifier: Apache-2.0
import {
  Scene,
  Group,
  Color,
  Matrix4,
  Vector3,
  Quaternion,
  InstancedMesh,
  SphereGeometry,
  ConeGeometry,
  MeshLambertMaterial,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  WebGLRenderer,
} from 'three';
import { defaultColorizeNode } from '../theme.js';
import { easeInOutCubic, easeOutCubic, clamp } from '../util/math.js';
import { resolveAdvanced, FLAG_DEFAULTS } from '../model/advanced.js';
import * as adv from './advanced.js';
import * as build from './build.js';
import * as effects from './effects.js';
import * as cam from './camera.js';
import * as input from './input.js';
import { SHAPES, geometryFor } from './geometry.js';
import { isCanvas } from '../util/dom.js';

export { makeLabelSprite } from './labels.js';

import type { BufferGeometry, Fog, FogExp2, Material, Mesh, Object3D, Sprite, WebGLRenderTarget } from 'three';
import type { RendererContext, RendererFactory, RendererInstance } from '../viz.js';
import type { PositionedScene, PositionedNode } from '../layout/scene.js';
import type { Theme } from '../theme.js';
import type { TrafficState } from '../traffic/engine.js';
import type { ItemTransform } from './build.js';
import type { BloomChain } from './postprocessing.js';

export interface ThreeOptions {
  camera?: 'orthographic' | 'perspective';
  /** true loads OrbitControls from three/addons; or pass a controls class */
  controls?: boolean | any;
  /**
   * let the controls pan (right drag). Off by default, so the camera always swivels around
   * the scene origin (0, 0) or the picked node
   */
  pan?: boolean;
  /**
   * inject a custom renderer (e.g. WebGPURenderer). Receives the `<canvas>` when the
   * visualization was created on one, else `undefined` (the renderer makes its own canvas)
   */
  createRenderer?: (canvas: HTMLCanvasElement | undefined) => any;
  labels?: 'sprite' | 'none' | ((node: PositionedNode, theme: Theme) => Object3D | null);
  layerPlanes?: boolean;
  arrows?: boolean;
  /** overrides the model's `advanced.shadow.enabled` */
  shadows?: boolean;
  pixelRatio?: number;
  antialias?: boolean;
  interactive?: boolean;
  /** click flies the camera to a node, Escape goes back; defaults to the model's `advanced.flags.picking` (on) */
  picking?: boolean;
  maxParticles?: number;
  autoFit?: boolean;
  /** ms */
  transition?: number;
  alpha?: boolean;
}

/**
 * Renderer factory for `createSystemViz({ renderer: threeRenderer() })`.
 */
export function threeRenderer(options: ThreeOptions = {}): RendererFactory {
  return (ctx) => new ThreeRendererInstance(ctx, options);
}

/**
 * three.js renderer (WebGL by default). Nodes are drawn with one InstancedMesh
 * per shape, edges with merged line geometry, particles with one InstancedMesh,
 * labels with canvas sprites. No custom shaders are used, so a WebGPURenderer
 * can be injected through `createRenderer`.
 *
 * World mapping: scene (x, y, z) -> three (x, z_up = elevation, y). The
 * orthographic "read" camera looks straight down so the picture matches the
 * 2D layout; the perspective camera explores the stacked layer planes.
 */
export class ThreeRendererInstance implements RendererInstance {
  id: string;
  ctx: RendererContext;
  theme: Theme;
  options: Required<Pick<ThreeOptions, 'camera' | 'labels' | 'layerPlanes' | 'arrows' | 'interactive' | 'maxParticles' | 'autoFit' | 'transition'>> & ThreeOptions;
  scene: PositionedScene | null;
  three: Scene;
  root: Group;
  layerGroups: Map<string, Group>;
  layerMode: 'stacked' | 'exploded' | 'flat';
  layerFactor: number;
  isolated: string | null;
  layerOpacity: Map<string, number>;
  width: number;
  height: number;
  ortho: OrthographicCamera;
  persp: PerspectiveCamera;
  camera: OrthographicCamera | PerspectiveCamera;
  /** lights built from `model.advanced` (see `_applyAdvanced`) */
  lights: Group;
  renderer: any;
  /** OrbitControls (or the class passed as `controls`) once loaded */
  controls: any;
  _removeKeyListener: (() => void) | undefined;
  domElement: HTMLCanvasElement | null;
  /** true when the canvas was supplied by the caller (`createSystemViz(canvas, ...)`): it is drawn into, never restyled or removed */
  ownsCanvas: boolean;
  /** resizes also set the canvas' CSS size (see the constructor) */
  _pinCanvasStyle = false;
  _ro?: ResizeObserver;
  geometries: Map<string, BufferGeometry>;
  nodeMaterial: MeshLambertMaterial;
  itemMaterial: MeshLambertMaterial;
  /** item materials for nodes with a style `itemColor`, by color (see `build.itemMaterialFor`) */
  itemColorMaterials = new Map<string, MeshLambertMaterial>();
  ghostMaterial: MeshBasicMaterial;
  particleGeometry: SphereGeometry;
  particleMaterial: MeshBasicMaterial;
  particles: InstancedMesh;
  arrowGeometry: ConeGeometry;
  nodeMeshes: { mesh: InstancedMesh, ids: string[] }[];
  nodeIndex: Map<string, { mesh: InstancedMesh, index: number }>;
  /**
   * item boxes (queue slots, stack frames, tree nodes), with keys and targets for transitions;
   * `leaving` meshes hold removed items shrinking away on their own clock (`start`, `duration`)
   */
  itemMeshes: { mesh: InstancedMesh, keys: string[], targets: ItemTransform[], ghost: boolean, leaving?: boolean, start?: number, duration?: number }[];
  /** objects built by `buildItems` (item meshes, tree links), replaced by `updateItems` */
  itemObjects: Object3D[];
  /** "+n" overflow badges by node id */
  badges: Map<string, Sprite>;
  labelObjects: Map<string, Object3D>;
  disposables: Object3D[];
  lastColors: Map<string, string>;
  pulseRings: Map<string, Mesh>;
  _tmpMatrix: Matrix4;
  _tmpPos: Vector3;
  _tmpQuat: Quaternion;
  _tmpScale: Vector3;
  _tmpColor: Color;
  /** node, group and label transition after a layout */
  _tween: { from: Map<string, { x: number, y: number, z: number }>, start: number, duration: number } | null;
  /** item transition after a layout or an item update */
  _itemTween: { from: Map<string, ItemTransform>, start: number, duration: number } | null;
  _selected: string | null;
  _hovered: string | null;
  /** nodes whose color must be recomputed even without traffic stats */
  _recolor: Set<string>;
  _fitRequested: boolean;
  /** pick history, last entry is the focused node */
  picks: { id: string, x: number, y: number, z: number, world?: Vector3 }[];
  /** true once the user orbits, pans or zooms (or picks): from then on resizes, layer and camera switches keep the view */
  _userMoved: boolean;
  /** look-at point of each camera when it was switched away from */
  _savedTargets: Map<OrthographicCamera | PerspectiveCamera, Vector3>;
  /** point the camera looks at (OrbitControls' target when controls are on) */
  _camTarget: Vector3;
  _camTween: { camera: OrthographicCamera | PerspectiveCamera, fromPos: Vector3, toPos: Vector3, fromTarget: Vector3, toTarget: Vector3, fromZoom: number, toZoom: number, start: number, duration: number } | null;
  /** named materials from `model.advanced.materials` */
  materials: Map<string, Material>;
  /** the first named material, else the built-in Lambert one */
  defaultMaterial: Material;
  advanced: ReturnType<typeof resolveAdvanced>;
  _advancedKey: string | null;
  /** fog from `advanced.fog`; on the scene only under the perspective camera */
  fog: Fog | FogExp2 | null = null;
  /** scene radius for automatic fog distances */
  _fogRadius = 0;
  /** the bloom post-processing chain once loaded (`advanced.bloom`) */
  bloom: BloomChain | null = null;
  _bloomLoad: Promise<void> | null = null;
  /** prefiltered environment map (`advanced.environment`) once loaded */
  _envTarget: WebGLRenderTarget | null = null;
  _envLoad: Promise<void> | null = null;
  _envPreset: string | null = null;
  /** resolves when the environment and bloom loads started by the last model change are done */
  effectsReady: Promise<void> = Promise.resolve();

  constructor(ctx: RendererContext, options: ThreeOptions) {
    this.id = 'three';
    this.ctx = ctx;
    this.theme = ctx.theme;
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
    this.scene = null;
    this.three = new Scene();
    this.three.background = new Color(this.theme.background);
    this.root = new Group();
    this.three.add(this.root);
    this.layerGroups = new Map();
    this.layerMode = 'stacked';
    this.layerFactor = 1;
    this.isolated = null;
    this.layerOpacity = new Map();

    const userCanvas = isCanvas(ctx.container) ? ctx.container : undefined;
    // a canvas that is not laid out yet (clientWidth 0) falls back to its width/height attributes
    const width = ctx.container?.clientWidth || userCanvas?.width || 800;
    const height = ctx.container?.clientHeight || userCanvas?.height || 600;
    this.width = width;
    this.height = height;
    this.ortho = new OrthographicCamera(-width / 2, width / 2, height / 2, -height / 2, -5000, 5000);
    // both cameras keep three's default +y up: OrbitControls swivels around the up axis,
    // so left/right drags spin the scene around the vertical and up/down tilts it
    this.ortho.position.copy(cam.TOP_VIEW).multiplyScalar(0.5);
    this.ortho.lookAt(0, 0, 0);
    this.persp = new PerspectiveCamera(45, width / height, 1, 20000);
    this.persp.position.set(0, 900, 900);
    this.persp.lookAt(0, 0, 0);
    this.camera = this.options.camera === 'perspective' ? this.persp : this.ortho;

    this.lights = new Group();
    this.lights.name = 'lights';
    this.three.add(this.lights);

    this.renderer = null;
    this.controls = null;
    this._removeKeyListener = undefined;
    this.domElement = null;
    this.ownsCanvas = false;
    if (ctx.container) {
      const create = this.options.createRenderer ?? ((canvas: HTMLCanvasElement | undefined) => new WebGLRenderer({ canvas, antialias: this.options.antialias ?? true, alpha: this.options.alpha ?? false }));
      this.renderer = create(userCanvas);
      this.renderer.setPixelRatio?.(this.options.pixelRatio ?? (typeof devicePixelRatio === 'number' ? Math.min(2, devicePixelRatio) : 1));
      // a caller's canvas sized only by its width/height attributes (no CSS size) would grow on every
      // resize once the pixel ratio enlarges its backing store, so its CSS size is pinned instead
      this._pinCanvasStyle = userCanvas != null && userCanvas.clientWidth === userCanvas.width && userCanvas.clientHeight === userCanvas.height;
      this.renderer.setSize?.(width, height, this._pinCanvasStyle);
      this.domElement = this.renderer.domElement ?? userCanvas ?? null;
      // the caller's canvas keeps its styles and its place in the page
      this.ownsCanvas = userCanvas != null;
      if (userCanvas && this.domElement !== userCanvas) {
        console.warn('systemviz: the custom renderer ignored the <canvas> passed to createSystemViz (createRenderer receives it as its argument); its own canvas is not attached');
      }
      if (this.domElement && !this.ownsCanvas) {
        this.domElement.style.width = '100%';
        this.domElement.style.height = '100%';
        this.domElement.style.display = 'block';
        ctx.container.appendChild(this.domElement);
      }
      if (typeof ResizeObserver !== 'undefined') {
        this._ro = new ResizeObserver(() => this.resize());
        this._ro.observe(ctx.container);
      }
      if (this.options.interactive && this.domElement) input.setupPicking(this, this.domElement);
      if (this.options.controls) this._setupControls();
    }

    // geometry pools
    this.geometries = new Map();
    for (const s of SHAPES) this.geometries.set(s, geometryFor(s));
    this.nodeMaterial = new MeshLambertMaterial({ color: 0xffffff });
    this.itemMaterial = new MeshLambertMaterial({ color: new Color(this.theme.item.fill) });
    this.ghostMaterial = new MeshBasicMaterial({ color: new Color(this.theme.item.stroke), transparent: true, opacity: 0.25 });
    this.particleGeometry = new SphereGeometry(1, 10, 8);
    // particles keep their exact colors under tone mapping; with bloom they are drawn brighter than white
    this.particleMaterial = new MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.particles = new InstancedMesh(this.particleGeometry, this.particleMaterial, this.options.maxParticles);
    this.particles.count = 0;
    this.particles.frustumCulled = false;
    this.three.add(this.particles);
    this.arrowGeometry = new ConeGeometry(0.5, 1, 8);

    this.nodeMeshes = [];
    this.nodeIndex = new Map();
    this.itemMeshes = [];
    this.itemObjects = [];
    this.badges = new Map();
    this.labelObjects = new Map();
    this.disposables = [];
    this.lastColors = new Map();
    this.pulseRings = new Map();
    this._tmpMatrix = new Matrix4();
    this._tmpPos = new Vector3();
    this._tmpQuat = new Quaternion();
    this._tmpScale = new Vector3();
    this._tmpColor = new Color();
    this._tween = null;
    this._itemTween = null;
    this._selected = null;
    this._hovered = null;
    this._recolor = new Set();
    this._fitRequested = false;
    this.picks = [];
    this._userMoved = false;
    this._savedTargets = new Map();
    this._camTarget = new Vector3();
    this._camTween = null;
    this.materials = new Map();
    this.defaultMaterial = this.nodeMaterial;
    this.advanced = resolveAdvanced(undefined);
    this._advancedKey = null;
    adv.applyAdvanced(this);
  }

  // ---------------------------- lights, materials, shadows (advanced.js)

  /** Whether shadows are on: the `shadows` option, else the model's `advanced.shadow.enabled`. */
  get shadows() {
    return this.options.shadows ?? Boolean(this.advanced.shadow.enabled);
  }

  // ------------------------------------------------------------ mapping

  /** scene -> three position (x, elevation, y) */
  _pos(x: number, y: number, z: number, out = new Vector3()) {
    return out.set(x, this._elev(z), y);
  }

  _elev(z: number) {
    if (this.layerMode === 'flat') return 0;
    return z * (this.layerMode === 'exploded' ? this.layerFactor : 1);
  }

  // ------------------------------------------------------------- scene

  setTheme(theme: Theme) {
    this.theme = theme;
    this.three.background = new Color(theme.background);
    this.itemMaterial.color.set(theme.item.fill);
    // fog and ground colors default to the theme's
    this._advancedKey = null;
    if (this.scene) this.setScene(this.scene, { animate: false });
  }

  setScene(scene: PositionedScene, opts: { animate?: boolean } = {}) {
    const prev = this.scene;
    this.scene = scene;
    const animate = (opts.animate ?? true) && this.options.transition > 0 && prev != null;
    // item boxes are read back from the meshes about to be rebuilt
    const items = animate ? build.itemSnapshot(this) : null;
    if (animate) {
      const from = new Map<string, { x: number, y: number, z: number }>();
      for (const n of prev?.nodes ?? []) from.set(n.id, { x: n.x, y: n.y, z: n.z });
      for (const g of prev?.groups ?? []) from.set(g.id, { x: g.x, y: g.y, z: g.z });
      this._tween = { from, start: -1, duration: this.options.transition };
      this._itemTween = { from: items!, start: -1, duration: this.options.transition };
    } else {
      this._tween = null;
      this._itemTween = null;
    }
    adv.applyAdvanced(this);
    build.buildScene(this, scene);
    if (items) {
      build.addLeavingItems(this, items);
      build.tweenItems(this, items, 0);
    }
    adv.placeLights(this);
    effects.placeEffects(this);
    this.lastColors.clear();
    if (this.options.autoFit && (!prev || this._fitRequested)) {
      this.fit();
      this._fitRequested = false;
    }
    if (this._selected) this.select(this._selected);
    // the focused node may have moved: follow it, keeping the user's angle and distance
    cam.followPick(this, animate);
  }

  /**
   * Only items changed (see `RendererInstance.updateItems`): rebuild the item
   * boxes and badges and move them from where they are, leaving nodes, edges,
   * labels and lights untouched.
   */
  updateItems(scene: PositionedScene, opts: { animate?: boolean; nodes?: ReadonlySet<string> } = {}) {
    if (scene !== this.scene) return this.setScene(scene, { animate: opts.animate });
    const animate = (opts.animate ?? true) && this.options.transition > 0;
    const from = animate ? build.itemSnapshot(this) : null;
    build.clearItems(this);
    build.buildItems(this, scene);
    if (from) {
      build.addLeavingItems(this, from);
      build.tweenItems(this, from, 0);
      this._itemTween = { from, start: -1, duration: this.options.transition };
    } else this._itemTween = null;
  }

  // -------------------------------------------------------------- frame

  frame(state: TrafficState) {
    if (!this.scene) return;
    this._tick(state);
    cam.tickCamera(this, state.now);
    this.controls?.update?.();
    effects.updateFog(this);
    if (this.bloom) {
      this.bloom.renderPass.camera = this.camera;
      this.bloom.composer.render(state.dt / 1000);
    } else this.renderer?.render?.(this.three, this.camera);
  }

  _tick(state: TrafficState) {
    const scene = this.scene!;
    // transition
    const tween = this._tween;
    if (tween) {
      if (tween.start < 0) tween.start = state.now;
      const t = clamp((state.now - tween.start) / tween.duration, 0, 1);
      const k = easeInOutCubic(t);
      for (const { mesh, ids } of this.nodeMeshes) {
        ids.forEach((id, i) => {
          const n = scene.nodeById.get(id)!;
          const from = tween.from.get(id);
          if (!from) return;
          build.setNodeMatrix(this, mesh, i, n, from.x + (n.x - from.x) * k, from.y + (n.y - from.y) * k, from.z + (n.z - from.z) * k);
        });
        build.instancesMoved(mesh);
      }
      for (const obj of this.disposables) {
        const ud = obj.userData;
        if (!ud?.base || !ud.id) continue;
        const from = tween.from.get(ud.id);
        if (!from) continue;
        const el = scene.nodeById.get(ud.id) ?? scene.groupById.get(ud.id);
        if (!el) continue;
        const x = ud.base.x + (from.x - el.x) * (1 - k);
        const y = ud.base.y + (from.y - el.y) * (1 - k);
        const z = ud.base.z + (from.z - el.z) * (1 - k);
        obj.position.copy(this._pos(x, y, z)).y += ud.lift ?? 0;
      }
      if (t >= 1) this._tween = null;
    }
    const itemTween = this._itemTween;
    if (itemTween) {
      // the frame that starts the tween already counts: an update lands every frame on a busy queue
      if (itemTween.start < 0) itemTween.start = state.now - (state.dt || 16);
      const t = clamp((state.now - itemTween.start) / itemTween.duration, 0, 1);
      // ease-out: each update restarts the tween from where the boxes are, and a busy queue
      // updates every frame, so the motion has to make real progress from its first frame
      build.tweenItems(this, itemTween.from, easeOutCubic(t));
      if (t >= 1) this._itemTween = null;
    }
    build.tweenLeaving(this, state.now);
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
    const touched = new Set<InstancedMesh>();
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
      (ring.material as Material).opacity = 0.15 + 0.5 * pulse;
      const s = 1 + pulse * 0.08;
      ring.scale.set(ring.userData.rx * s, ring.userData.ry * s, 1);
    }
  }

  // -------------------------------------- camera and picks (camera.js)

  /** Frame the whole scene with both cameras; also forgets the user's own view. */
  fit() {
    return cam.fit(this);
  }

  /**
   * Focus a node and push it onto the pick list.
   * @returns the pick list (ids)
   */
  pushPick(id: string): string[] {
    return cam.pushPick(this, id);
  }

  /**
   * Drop the last pick and return to the previous one (or the overview).
   * @returns the pick list (ids)
   */
  popPick(): string[] {
    return cam.popPick(this);
  }

  /** Clear the pick list and return to the overview. */
  clearPicks() {
    return cam.clearPicks(this);
  }

  /**
   * The node under a point of the canvas, given in normalized device
   * coordinates (-1 to 1, y up), or null. Clicks pick with this.
   */
  pickAt(x: number, y: number): string | null {
    return input.pickAt(this, x, y);
  }

  /**
   * Whether click-to-focus / Escape-to-go-back is on: the `picking` option,
   * else the model's `advanced.flags.picking`, else its older `view.picking`,
   * else on.
   */
  get picking(): boolean {
    const meta = this.ctx.viz?.graph?.meta;
    return this.options.picking ?? meta?.advanced?.flags?.picking ?? meta?.view?.picking ?? FLAG_DEFAULTS.picking;
  }

  resize() {
    return cam.resize(this);
  }

  setCamera(kind: 'orthographic' | 'perspective') {
    cam.setCamera(this, kind);
    effects.syncFog(this);
  }

  _setupControls() {
    return cam.setupControls(this);
  }

  // ------------------------------------------- selection (input.js)

  select(id: string | null) {
    const prev = this._selected;
    this._selected = id;
    for (const nid of [prev, id]) {
      if (!nid) continue;
      this.lastColors.delete(nid);
      this._recolor.add(nid);
    }
  }

  // ------------------------------------------------------------- layers

  setLayerMode(mode: 'stacked' | 'exploded' | 'flat', opts: { factor?: number } = {}) {
    this.layerMode = mode;
    this.layerFactor = opts.factor ?? 2;
    if (this.scene) this.setScene(this.scene, { animate: false });
    if (!this._userMoved) this.fit();
  }

  isolateLayer(id: string | null) {
    this.isolated = id;
    this._applyLayerVisibility();
  }

  fadeLayer(id: string, opacity: number) {
    this.layerOpacity.set(id, opacity);
    this._applyLayerVisibility();
  }

  _applyLayerVisibility() {
    for (const [id, g] of this.layerGroups) {
      g.visible = !this.isolated || this.isolated === id;
      const op = this.layerOpacity.get(id);
      g.traverse((o: Object3D) => {
        const m = (o as any).material;
        if (!m || op == null) return;
        m.transparent = true;
        m.opacity = op * (m.userData?.baseOpacity ?? 1);
      });
    }
    // node instances are not per layer; hide by scaling to zero when isolated
    if (this.scene) {
      for (const { mesh, ids } of this.nodeMeshes) {
        ids.forEach((id, i) => {
          const n = this.scene!.nodeById.get(id)!;
          const hidden = this.isolated && n.layer !== this.isolated;
          if (hidden) {
            this._tmpMatrix.makeScale(0, 0, 0);
            mesh.setMatrixAt(i, this._tmpMatrix);
          } else build.setNodeMatrix(this, mesh, i, n, n.x, n.y, n.z);
        });
        build.instancesMoved(mesh);
      }
    }
  }

  dispose() {
    effects.disposeEffects(this);
    this._ro?.disconnect();
    this._removeKeyListener?.();
    input.forgetPicked(this);
    build.clearRoot(this);
    for (const g of this.geometries.values()) g.dispose();
    this.particles.dispose();
    this.particleGeometry.dispose();
    this.arrowGeometry.dispose();
    this.nodeMaterial.dispose();
    this.itemMaterial.dispose();
    for (const m of this.itemColorMaterials.values()) m.dispose();
    this.itemColorMaterials.clear();
    this.ghostMaterial.dispose();
    this.particleMaterial.dispose();
    for (const m of this.materials.values()) m.dispose();
    for (const obj of [...this.lights.children]) (obj as { dispose?: () => void }).dispose?.();
    this.controls?.dispose?.();
    this.renderer?.dispose?.();
    if (!this.ownsCanvas) this.domElement?.remove();
    this.domElement = null;
    this.scene = null;
  }
}
