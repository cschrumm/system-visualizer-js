// SPDX-License-Identifier: Apache-2.0
import {
  Group,
  Color,
  Vector3,
  Euler,
  InstancedMesh,
  Mesh,
  BoxGeometry,
  PlaneGeometry,
  RingGeometry,
  BufferGeometry,
  EdgesGeometry,
  Float32BufferAttribute,
  LineSegments,
  LineBasicMaterial,
  LineDashedMaterial,
  MeshBasicMaterial,
  ShadowMaterial,
  TubeGeometry,
  CurvePath,
  LineCurve3,
  DoubleSide,
} from 'three';
import { boundsInfo } from '../layout/scene.js';
import { labelTextColor } from '../util/color.js';
import { makeLabelSprite } from './labels.js';
import { SHAPES } from './geometry.js';
import * as adv from './advanced.js';

/**
 * Builds the three.js objects for a positioned scene: layer planes, shadow
 * catchers, group slabs, instanced node and item meshes, pulse rings, edges and
 * labels. Each function takes the renderer, which owns the shared state.
 */
/** @typedef {import('./index.js').ThreeRendererInstance} R */
/** @typedef {import('../layout/scene.js').PositionedScene} PositionedScene */
/** @typedef {import('../layout/scene.js').PositionedNode} PositionedNode */
/** @typedef {import('three').Object3D} Object3D */

/**
 * @param {R} r
 * @param {PositionedScene} scene
 */
export function buildScene(r, scene) {
  clearRoot(r);
  const theme = r.theme;
  const byLayer = /** @type {Map<string, Group>} */ (new Map());
  for (const l of scene.layers) {
    const g = new Group();
    g.name = `layer:${l.id}`;
    g.userData.layerId = l.id;
    r.root.add(g);
    byLayer.set(l.id, g);
  }
  r.layerGroups = byLayer;
  const groupFor = (layerId) => byLayer.get(layerId) ?? r.root;

  // layer planes
  if (r.options.layerPlanes) {
    for (const l of scene.layers) {
      const geo = new PlaneGeometry(l.width, l.height);
      const mat = new MeshBasicMaterial({ color: new Color(theme.layer.fill), transparent: true, opacity: theme.layer.opacity, side: DoubleSide, depthWrite: false });
      const mesh = new Mesh(geo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.copy(r._pos(l.x, l.y, l.z)).y -= 1;
      mesh.userData = { type: 'layer', id: l.id, base: { x: l.x, y: l.y, z: l.z } };
      groupFor(l.id).add(mesh);
      r.disposables.push(mesh);
      const edges = new LineSegments(new EdgesGeometry(geo), new LineBasicMaterial({ color: new Color(theme.layer.stroke), transparent: true, opacity: 0.8 }));
      edges.rotation.x = -Math.PI / 2;
      edges.position.copy(mesh.position);
      edges.userData = { type: 'layer-outline', id: l.id, base: { x: l.x, y: l.y, z: l.z } };
      groupFor(l.id).add(edges);
      r.disposables.push(edges);
      if (r.options.labels === 'sprite' && l.label) {
        const sprite = makeLabelSprite(l.label, { color: theme.muted, scale: 0.45 });
        if (sprite) {
          sprite.position.copy(r._pos(l.x - l.width / 2 + 40, l.y - l.height / 2 + 12, l.z)).y += 2;
          groupFor(l.id).add(sprite);
          r.disposables.push(sprite);
        }
      }
    }
  }

  // shadow catchers: layer planes use MeshBasicMaterial, which cannot show shadows
  const shadow = r.advanced.shadow;
  if (r.shadows && shadow.receivers !== 'none') {
    const b = boundsInfo(scene.bounds);
    const planes = shadow.receivers === 'ground' || !scene.layers.length
      ? [{ id: null, x: b.cx, y: b.cy, z: scene.bounds.minZ, width: b.width * 1.5 + 200, height: b.height * 1.5 + 200 }]
      : scene.layers;
    for (const l of planes) {
      const mesh = new Mesh(new PlaneGeometry(l.width, l.height), new ShadowMaterial({ opacity: shadow.opacity, depthWrite: false }));
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.copy(r._pos(l.x, l.y, l.z)).y -= 0.5;
      mesh.receiveShadow = true;
      mesh.userData = { type: 'shadow', id: l.id, base: { x: l.x, y: l.y, z: l.z } };
      (l.id ? groupFor(l.id) : r.root).add(mesh);
      r.disposables.push(mesh);
    }
  }

  // groups (translucent slabs with outline)
  for (const g of scene.groups) {
    const geo = new BoxGeometry(g.width, g.depth, g.height);
    const mat = new MeshBasicMaterial({ color: new Color(g.style.color), transparent: true, opacity: g.style.opacity ?? theme.group.opacity, depthWrite: false });
    const mesh = new Mesh(geo, mat);
    mesh.position.copy(r._pos(g.x, g.y, g.z)).y += g.depth / 2;
    mesh.userData = { type: 'group', id: g.id, base: { x: g.x, y: g.y, z: g.z }, lift: g.depth / 2 };
    groupFor(g.layer).add(mesh);
    r.disposables.push(mesh);
    const outline = new LineSegments(new EdgesGeometry(geo), new LineBasicMaterial({ color: new Color(theme.group.stroke), transparent: true, opacity: 0.6 }));
    outline.position.copy(mesh.position);
    outline.userData = { type: 'group-outline', id: g.id, base: { x: g.x, y: g.y, z: g.z }, lift: g.depth / 2 };
    groupFor(g.layer).add(outline);
    r.disposables.push(outline);
    if (g.label) addLabel(r, g.id, g.label, g.x - g.width / 2 + 10, g.y - g.height / 2 + 10, g.z, g.depth + 4, theme.text, groupFor(g.layer), 'left');
  }

  // nodes: one InstancedMesh per shape and material
  /** @type {Map<string, { shape: string, material: import('three').Material, nodes: PositionedNode[] }>} */
  const byShape = new Map();
  for (const n of scene.nodes) {
    const shape = SHAPES.includes(/** @type {any} */ (n.style.shape)) ? n.style.shape : 'box';
    const material = adv.materialFor(r, n) ?? r.defaultMaterial;
    const key = `${shape}|${material.uuid}`;
    if (!byShape.has(key)) byShape.set(key, { shape, material, nodes: [] });
    /** @type {any} */ (byShape.get(key)).nodes.push(n);
  }
  r.nodeMeshes = [];
  r.nodeIndex = new Map();
  const shadows = r.shadows;
  for (const { shape, material, nodes } of byShape.values()) {
    const mesh = new InstancedMesh(/** @type {BufferGeometry} */ (r.geometries.get(shape)), material, nodes.length);
    mesh.userData = { type: 'nodes', shape };
    mesh.frustumCulled = false;
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    nodes.forEach((n, i) => {
      setNodeMatrix(r, mesh, i, n, n.x, n.y, n.z);
      mesh.setColorAt(i, r._tmpColor.set(n.style.color));
      r.nodeIndex.set(n.id, { mesh, index: i });
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.instanceMatrix.needsUpdate = true;
    r.root.add(mesh);
    r.nodeMeshes.push({ mesh, ids: nodes.map((n) => n.id) });
    r.disposables.push(mesh);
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
    for (const { n, it } of items) if (isUpright(r, n)) floor.set(n.id, Math.max(floor.get(n.id) ?? -Infinity, it.y + it.height / 2));
    for (const [list, material] of [[solid, r.itemMaterial], [ghosts, r.ghostMaterial]]) {
      if (!list.length) continue;
      const mesh = new InstancedMesh(/** @type {BufferGeometry} */ (r.geometries.get('box')), /** @type {any} */ (material), list.length);
      mesh.frustumCulled = false;
      mesh.userData = { type: 'items', entries: list };
      list.forEach(({ n, it }, i) => {
        const d = it.depth ?? 6;
        if (isUpright(r, n)) {
          // at a right angle to the base: the micro layout's y axis becomes height above the base box
          const p = r._pos(n.x + it.x, n.y, n.z);
          p.y += n.depth + (/** @type {number} */ (floor.get(n.id)) - it.y) + 0.5;
          r._tmpMatrix.compose(p, r._tmpQuat.identity(), r._tmpScale.set(it.width, it.height, d));
        } else {
          const p = r._pos(n.x + it.x, n.y + it.y, n.z);
          p.y += n.depth + d / 2 + 0.5;
          r._tmpMatrix.compose(p, r._tmpQuat.identity(), r._tmpScale.set(it.width, d, it.height));
        }
        mesh.setMatrixAt(i, r._tmpMatrix);
      });
      mesh.instanceMatrix.needsUpdate = true;
      r.root.add(mesh);
      r.disposables.push(mesh);
    }
    // tree links
    const linkPos = [];
    for (const { n, it } of items) {
      if (!it.parent) continue;
      const parent = n.items?.find((x) => x.id === it.parent);
      if (!parent) continue;
      const a = r._pos(n.x + parent.x, n.y + parent.y, n.z);
      const b = r._pos(n.x + it.x, n.y + it.y, n.z);
      linkPos.push(a.x, a.y + n.depth + 1, a.z, b.x, b.y + n.depth + 1, b.z);
    }
    if (linkPos.length) {
      const geo = new BufferGeometry();
      geo.setAttribute('position', new Float32BufferAttribute(linkPos, 3));
      const lines = new LineSegments(geo, new LineBasicMaterial({ color: new Color(theme.item.stroke) }));
      r.root.add(lines);
      r.disposables.push(lines);
    }
  }

  // pulse rings for long-running services
  r.pulseRings = new Map();
  for (const n of scene.nodes) {
    if (!n.longRunning) continue;
    const ring = new Mesh(new RingGeometry(0.92, 1, 48), new MeshBasicMaterial({ color: new Color(n.style.color), transparent: true, opacity: 0.5, side: DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.copy(r._pos(n.x, n.y, n.z)).y += 1;
    ring.userData = { type: 'pulse', id: n.id, base: { x: n.x, y: n.y, z: n.z }, lift: 1, rx: n.width / 2 + 10, ry: n.height / 2 + 10 };
    ring.scale.set(n.width / 2 + 10, n.height / 2 + 10, 1);
    r.root.add(ring);
    r.pulseRings.set(n.id, ring);
    r.disposables.push(ring);
  }

  // edges
  buildEdges(r, scene);

  // labels
  r.labelObjects = new Map();
  if (r.options.labels !== 'none') {
    for (const n of scene.nodes) {
      const label = n.label ?? n.id;
      const color = labelTextColor(n.style.color);
      if (typeof r.options.labels === 'function') {
        const obj = r.options.labels(n, theme);
        if (obj) {
          obj.position.copy(r._pos(n.x, n.y, n.z)).y += n.depth + 2;
          obj.userData = { type: 'label', id: n.id, base: { x: n.x, y: n.y, z: n.z }, lift: n.depth + 2 };
          groupFor(n.layer).add(obj);
          r.labelObjects.set(n.id, obj);
          r.disposables.push(obj);
        }
      } else {
        const isPrimitive = (n.items?.length ?? 0) > 0 || n.kind === 'queue' || n.kind === 'stack' || n.kind === 'tree';
        const ly = isPrimitive ? n.y - n.height / 2 + 10 : n.y;
        addLabel(r, n.id, label, n.x, ly, n.z, n.depth + 2, isPrimitive ? theme.text : color, groupFor(n.layer), 'center');
      }
    }
  }
  r._applyLayerVisibility();
}

/**
 * @param {R} r
 * @param {string} id @param {string} text @param {number} x @param {number} y @param {number} z @param {number} lift @param {string} color @param {Object3D} parent @param {'left'|'center'} align
 */
export function addLabel(r, id, text, x, y, z, lift, color, parent, align) {
  const sprite = makeLabelSprite(text, { color, scale: 0.42 });
  if (!sprite) return;
  if (align === 'left') sprite.center.set(0, 0.5);
  sprite.position.copy(r._pos(x, y, z)).y += lift;
  sprite.userData = { type: 'label', id, base: { x, y, z }, lift };
  parent.add(sprite);
  r.labelObjects.set(id, sprite);
  r.disposables.push(sprite);
}

/**
 * @param {R} r
 * @param {PositionedScene} scene
 */
export function buildEdges(r, scene) {
  const solid = [];
  const solidColors = [];
  const dashed = [];
  const dashedColors = [];
  const arrows = [];
  for (const e of scene.edges) {
    const pts = e.points.map((p) => r._pos(p.x, p.y, p.z));
    const material = adv.materialFor(r, e);
    if (material && pts.length >= 2) addTube(r, e, pts, material);
    if (r.options.arrows && e.style.arrow && pts.length >= 2) {
      arrows.push({ a: pts[pts.length - 2], b: pts[pts.length - 1], color: e.style.color, size: 6 + e.style.width * 2 });
      if (e.bidirectional) arrows.push({ a: pts[1], b: pts[0], color: e.style.color, size: 6 + e.style.width * 2 });
    }
    if (material) continue;
    const c = r._tmpColor.set(e.style.color);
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
      ? new LineDashedMaterial({ vertexColors: true, dashSize: 6, gapSize: 4, transparent: true, opacity: r.theme.edge.opacity })
      : new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: r.theme.edge.opacity });
    const lines = new LineSegments(geo, mat);
    if (dash) lines.computeLineDistances();
    lines.frustumCulled = false;
    r.root.add(lines);
    r.disposables.push(lines);
  };
  make(solid, solidColors, false);
  make(dashed, dashedColors, true);
  if (arrows.length) {
    const mesh = new InstancedMesh(r.arrowGeometry, new MeshBasicMaterial({ color: 0xffffff }), arrows.length);
    mesh.frustumCulled = false;
    const up = new Vector3(0, 1, 0);
    const dir = new Vector3();
    arrows.forEach(({ a, b, color, size }, i) => {
      dir.subVectors(b, a).normalize();
      r._tmpQuat.setFromUnitVectors(up, dir);
      r._tmpPos.copy(b).addScaledVector(dir, -size / 2);
      r._tmpPos.y += 1;
      r._tmpMatrix.compose(r._tmpPos, r._tmpQuat, r._tmpScale.set(size, size, size));
      mesh.setMatrixAt(i, r._tmpMatrix);
      mesh.setColorAt(i, r._tmpColor.set(color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    r.root.add(mesh);
    r.disposables.push(mesh);
  }
}

/**
 * Edge with a named material: a tube along its points, since lit materials cannot shade lines.
 * The material is cloned and its color multiplied by the edge color.
 * @param {R} r
 * @param {import('../layout/scene.js').PositionedEdge} e @param {Vector3[]} pts @param {import('three').Material} material
 */
export function addTube(r, e, pts, material) {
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
  mat.color?.multiply(r._tmpColor.set(e.style.color));
  const mesh = new Mesh(geo, mat);
  mesh.castShadow = r.shadows;
  mesh.receiveShadow = r.shadows;
  mesh.userData = { type: 'edge-tube', id: e.id };
  r.root.add(mesh);
  r.disposables.push(mesh);
}

/**
 * @param {R} r
 * @param {InstancedMesh} mesh @param {number} i @param {PositionedNode} n @param {number} x @param {number} y @param {number} z
 */
export function setNodeMatrix(r, mesh, i, n, x, y, z) {
  const p = r._pos(x, y, z, r._tmpPos);
  p.y += n.depth / 2;
  const q = r._tmpQuat.identity();
  if (n.style.shape === 'capsule') q.setFromEuler(new Euler(0, 0, Math.PI / 2));
  const s = n.style.shape === 'capsule' ? r._tmpScale.set(n.height, n.width, n.depth) : r._tmpScale.set(n.width, n.depth, n.height);
  r._tmpMatrix.compose(p, q, s);
  mesh.setMatrixAt(i, r._tmpMatrix);
}

/**
 * Whether a node's items (queue slots, stack frames) stand at a right angle on
 * top of its base box: an `orthogonal` queue or stack, and only under the
 * perspective camera (the top view would show just their edges). The base box
 * itself always lies on the layer plane.
 * @param {R} r
 * @param {PositionedNode} n
 */
export function isUpright(r, n) {
  return Boolean(n.orthogonal) && r.camera === r.persp;
}

/**
 * @param {R} r
 * @param {import('three').Material} m  materials owned by the renderer, not by one mesh
 */
export function isShared(r, m) {
  return m === r.nodeMaterial || m === r.itemMaterial || m === r.ghostMaterial || r.materials.get(m.name) === m;
}

/** @param {R} r */
export function clearRoot(r) {
  for (const obj of r.disposables) {
    obj.removeFromParent();
    const o = /** @type {any} */ (obj);
    if (o.geometry && !r.geometries.has(o.userData?.shape) && o.geometry !== r.arrowGeometry && o.geometry !== r.particleGeometry && !(o instanceof InstancedMesh && o.userData.type === 'nodes') && o.userData?.type !== 'items') o.geometry.dispose?.();
    if (o.material && !isShared(r, o.material)) {
      if (o.material.map) o.material.map.dispose?.();
      o.material.dispose?.();
    }
  }
  r.disposables = [];
  for (const g of r.layerGroups.values()) g.removeFromParent();
  r.layerGroups = new Map();
}
