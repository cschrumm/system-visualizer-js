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
  Sprite,
} from 'three';
import { boundsInfo } from '../layout/scene.js';
import { labelTextColor } from '../util/color.js';
import { clamp, easeInOutCubic } from '../util/math.js';
import { makeLabelSprite } from './labels.js';
import { SHAPES } from './geometry.js';
import * as adv from './advanced.js';
import { buildGround } from './effects.js';
import type { Material, Object3D } from 'three';
import type { PositionedScene, PositionedNode, PositionedEdge, PositionedItem } from '../layout/scene.js';
import type { ThreeRendererInstance as R } from './index.js';

/**
 * Builds the three.js objects for a positioned scene: layer planes, shadow
 * catchers, group slabs, instanced node and item meshes, pulse rings, edges and
 * labels. Each function takes the renderer, which owns the shared state.
 */

export function buildScene(r: R, scene: PositionedScene) {
  clearRoot(r);
  const theme = r.theme;
  const byLayer = new Map<string, Group>();
  for (const l of scene.layers) {
    const g = new Group();
    g.name = `layer:${l.id}`;
    g.userData.layerId = l.id;
    r.root.add(g);
    byLayer.set(l.id, g);
  }
  r.layerGroups = byLayer;
  const groupFor = (layerId: string) => byLayer.get(layerId) ?? r.root;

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

  // the lit ground (advanced.ground) receives shadows itself
  const ground = buildGround(r, scene);
  const lowest = scene.layers.length ? Math.min(...scene.layers.map((l) => l.z)) : scene.bounds.minZ;

  // shadow catchers: layer planes use MeshBasicMaterial, which cannot show shadows
  const shadow = r.advanced.shadow;
  if (r.shadows && shadow.receivers !== 'none') {
    const b = boundsInfo(scene.bounds);
    const planes = shadow.receivers === 'ground' || !scene.layers.length
      ? (ground ? [] : [{ id: null, x: b.cx, y: b.cy, z: scene.bounds.minZ, width: b.width * 1.5 + 200, height: b.height * 1.5 + 200 }])
      : scene.layers.filter((l) => !(ground && l.z === lowest));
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
  const byShape = new Map<string, { shape: string, material: Material, nodes: PositionedNode[] }>();
  for (const n of scene.nodes) {
    const shape = (SHAPES as readonly string[]).includes(n.style.shape) ? n.style.shape : 'box';
    const material = adv.materialFor(r, n) ?? r.defaultMaterial;
    const key = `${shape}|${material.uuid}`;
    let entry = byShape.get(key);
    if (!entry) {
      entry = { shape, material, nodes: [] };
      byShape.set(key, entry);
    }
    entry.nodes.push(n);
  }
  r.nodeMeshes = [];
  r.nodeIndex = new Map();
  const shadows = r.shadows;
  for (const { shape, material, nodes } of byShape.values()) {
    const mesh = new InstancedMesh(r.geometries.get(shape)!, material, nodes.length);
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

  // items (queue slots, stack frames, tree nodes) and overflow badges
  r.itemMeshes = [];
  r.itemObjects = [];
  buildItems(r, scene);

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
        // upright items stand in the middle of the base: the label moves to its front edge
        const ly = !isPrimitive ? n.y : isUpright(r, n) ? n.y + n.height / 2 - 8 : n.y - n.height / 2 + 10;
        addLabel(r, n.id, label, n.x, ly, n.z, n.depth + 2, isPrimitive ? theme.text : color, groupFor(n.layer), 'center');
      }
    }
  }
  r._applyLayerVisibility();
}

/**
 * Item boxes (queue slots, stack frames, tree nodes), tree links and "+n"
 * overflow badges. `buildScene` calls it; `updateItems` calls it alone (after
 * {@link clearItems}) when only items changed, leaving nodes, edges and labels as they are.
 */
export function buildItems(r: R, scene: PositionedScene) {
  const theme = r.theme;
  const items: { n: PositionedNode, it: PositionedItem }[] = [];
  for (const n of scene.nodes) for (const it of n.items ?? []) items.push({ n, it });
  if (items.length) {
    // one mesh per material: the theme's item color first, then each node `itemColor`, then the ghost slots
    const solid = new Map<Material, typeof items>([[r.itemMaterial, []]]);
    for (const x of items) {
      if (x.it.ghost) continue;
      const material = itemMaterialFor(r, x.n.style.itemColor);
      let list = solid.get(material);
      if (!list) solid.set(material, (list = []));
      list.push(x);
    }
    const sets: [typeof items, Material][] = [...solid].map(([material, list]): [typeof items, Material] => [list, material]);
    sets.push([items.filter((x) => x.it.ghost), r.ghostMaterial]);
    for (const [list, material] of sets) {
      if (!list.length) continue;
      const mesh = new InstancedMesh(r.geometries.get('box')!, material, list.length);
      mesh.frustumCulled = false;
      mesh.userData = { type: 'items', entries: list };
      const keys: string[] = [];
      const targets: ItemTransform[] = [];
      list.forEach(({ n, it }, i) => {
        const t = itemTransform(r, n, it);
        r._tmpMatrix.compose(t.p, r._tmpQuat.identity(), t.s);
        mesh.setMatrixAt(i, r._tmpMatrix);
        keys.push(itemKey(n.id, it.id));
        targets.push(t);
      });
      mesh.instanceMatrix.needsUpdate = true;
      r.root.add(mesh);
      r.disposables.push(mesh);
      r.itemObjects.push(mesh);
      r.itemMeshes.push({ mesh, keys, targets, ghost: material === r.ghostMaterial });
    }
    // tree links: flat on the base's top face, or upright as branches rising from each parent
    const linkPos: number[] = [];
    for (const { n, it } of items) {
      if (!it.parent) continue;
      const parent = n.items?.find((x) => x.id === it.parent);
      if (!parent) continue;
      const pu = parent.upright;
      const cu = it.upright;
      if (isUpright(r, n) && pu && cu) {
        // up from the parent's top face, across at mid height, up into the child's bottom face
        const base = r._pos(n.x, n.y, n.z).y + n.depth + 0.5;
        const a = r._pos(n.x + pu.x, n.y, n.z);
        const b = r._pos(n.x + cu.x, n.y, n.z);
        const y0 = base + pu.rise + pu.height;
        const y1 = base + cu.rise;
        const ym = (y0 + y1) / 2;
        linkPos.push(a.x, y0, a.z, a.x, ym, a.z, a.x, ym, a.z, b.x, ym, b.z, b.x, ym, b.z, b.x, y1, b.z);
        continue;
      }
      const a = r._pos(n.x + parent.x, n.y + parent.y, n.z);
      const b = r._pos(n.x + it.x, n.y + it.y, n.z);
      linkPos.push(a.x, a.y + n.depth + 1, a.z, b.x, b.y + n.depth + 1, b.z);
    }
    if (linkPos.length) {
      const geo = new BufferGeometry();
      geo.setAttribute('position', new Float32BufferAttribute(linkPos, 3));
      const lines = new LineSegments(geo, new LineBasicMaterial({ color: new Color(theme.item.stroke) }));
      lines.userData = { type: 'tree-links' };
      r.root.add(lines);
      r.disposables.push(lines);
      r.itemObjects.push(lines);
    }
  }
  syncBadges(r, scene);
}

/**
 * The material for items of a node with this `itemColor`: the shared item
 * material when there is none, else one cached per color (disposed with the renderer).
 */
export function itemMaterialFor(r: R, color: string | undefined): Material {
  if (!color) return r.itemMaterial;
  let material = r.itemColorMaterials.get(color);
  if (!material) {
    material = r.itemMaterial.clone();
    material.color.set(color);
    material.userData = { itemColor: color };
    r.itemColorMaterials.set(color, material);
  }
  return material;
}

/**
 * Remove the objects {@link buildItems} made, except item boxes that are still
 * shrinking away (they finish on their own clock, see {@link tweenLeaving}).
 */
export function clearItems(r: R) {
  const gone = new Set<Object3D>(r.itemObjects);
  for (const obj of r.itemObjects) disposeObject(r, obj);
  r.itemObjects = [];
  r.itemMeshes = r.itemMeshes.filter((m) => m.leaving);
  r.disposables = r.disposables.filter((o) => !gone.has(o));
}

/**
 * "+n" badges for queues and stacks holding more items than they draw
 * (`meta.overflow`): on top of an upright column, else at the front corner of
 * the base. A badge is kept while its count is unchanged.
 */
export function syncBadges(r: R, scene: PositionedScene) {
  const want = new Map<string, { n: PositionedNode, text: string }>();
  if (r.options.labels !== 'none') {
    for (const n of scene.nodes) {
      const over = Number(n.meta?.overflow) || 0;
      if (over > 0) want.set(n.id, { n, text: `+${over}` });
    }
  }
  const stale = new Set<Object3D>();
  for (const [id, sprite] of r.badges) {
    if (want.get(id)?.text === sprite.userData.text) continue;
    disposeObject(r, sprite);
    stale.add(sprite);
    r.badges.delete(id);
  }
  if (stale.size) r.disposables = r.disposables.filter((o) => !stale.has(o));
  for (const [id, { n, text }] of want) {
    let sprite = r.badges.get(id);
    if (!sprite) {
      const made = makeLabelSprite(text, { color: labelTextColor(n.style.color), background: n.style.color, scale: 0.32 });
      if (!made) continue;
      sprite = made;
      r.badges.set(id, sprite);
      r.disposables.push(sprite);
    }
    const upright = isUpright(r, n);
    const x = upright ? n.x : n.x + n.width / 2 - 4;
    const y = upright ? n.y : n.y + n.height / 2 - 4;
    const lift = upright ? n.depth + (n.rise ?? 0) + 6 : n.depth + 2;
    sprite.center.set(upright ? 0.5 : 1, 0);
    sprite.position.copy(r._pos(x, y, n.z)).y += lift;
    sprite.userData = { type: 'overflow', id, text, base: { x, y, z: n.z }, lift };
    const parent = r.layerGroups.get(n.layer) ?? r.root;
    if (sprite.parent !== parent) parent.add(sprite);
  }
}

export function addLabel(r: R, id: string, text: string, x: number, y: number, z: number, lift: number, color: string, parent: Object3D, align: 'left' | 'center') {
  const sprite = makeLabelSprite(text, { color, scale: 0.42 });
  if (!sprite) return;
  if (align === 'left') sprite.center.set(0, 0.5);
  sprite.position.copy(r._pos(x, y, z)).y += lift;
  sprite.userData = { type: 'label', id, base: { x, y, z }, lift };
  parent.add(sprite);
  r.labelObjects.set(id, sprite);
  r.disposables.push(sprite);
}

export function buildEdges(r: R, scene: PositionedScene) {
  const solid: number[] = [];
  const solidColors: number[] = [];
  const dashed: number[] = [];
  const dashedColors: number[] = [];
  const arrows: { a: Vector3, b: Vector3, color: string, size: number }[] = [];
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
  const make = (positions: number[], colors: number[], dash: boolean) => {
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
 */
export function addTube(r: R, e: PositionedEdge, pts: Vector3[], material: Material) {
  const radius = Math.max(1, e.style.width);
  const path = new CurvePath<Vector3>();
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i].clone();
    const b = pts[i + 1].clone();
    a.y += radius + 1;
    b.y += radius + 1;
    if (a.distanceToSquared(b) > 1e-6) path.add(new LineCurve3(a, b));
  }
  if (!path.curves.length) return;
  const geo = new TubeGeometry(path, Math.max(8, path.curves.length * 12), radius, 8, false);
  const mat = material.clone() as Material & { color?: Color };
  mat.color?.multiply(r._tmpColor.set(e.style.color));
  const mesh = new Mesh(geo, mat);
  mesh.castShadow = r.shadows;
  mesh.receiveShadow = r.shadows;
  mesh.userData = { type: 'edge-tube', id: e.id };
  r.root.add(mesh);
  r.disposables.push(mesh);
}

export function setNodeMatrix(r: R, mesh: InstancedMesh, i: number, n: PositionedNode, x: number, y: number, z: number) {
  const p = r._pos(x, y, z, r._tmpPos);
  p.y += n.depth / 2;
  const q = r._tmpQuat.identity();
  if (n.style.shape === 'capsule') q.setFromEuler(new Euler(0, 0, Math.PI / 2));
  const s = n.style.shape === 'capsule' ? r._tmpScale.set(n.height, n.width, n.depth) : r._tmpScale.set(n.width, n.depth, n.height);
  r._tmpMatrix.compose(p, q, s);
  mesh.setMatrixAt(i, r._tmpMatrix);
}

/**
 * After moving instances: upload the matrices and drop the cached bounds.
 * three.js computes an instanced mesh's bounding sphere on the first raycast
 * and keeps it, so without this, picking misses instances that moved outside it.
 */
export function instancesMoved(mesh: InstancedMesh) {
  mesh.instanceMatrix.needsUpdate = true;
  mesh.boundingSphere = null;
  mesh.boundingBox = null;
}

/** World-space center and size of an item box. */
export type ItemTransform = { p: Vector3, s: Vector3 };

/** Key of an item across scene rebuilds, so transitions can move it. */
export function itemKey(nodeId: string, itemId: string) {
  return `${nodeId}\u0000${itemId}`;
}

/**
 * Where an item box goes: flat on the base box's top face, or, for an upright
 * node, standing on it at its {@link PositionedItem.upright} placement.
 */
export function itemTransform(r: R, n: PositionedNode, it: PositionedItem): ItemTransform {
  const u = it.upright;
  if (u && isUpright(r, n)) {
    const p = r._pos(n.x + u.x, n.y, n.z);
    p.y += n.depth + u.rise + u.height / 2 + 0.5;
    return { p, s: new Vector3(u.width, u.height, u.depth) };
  }
  const d = it.depth ?? 6;
  const p = r._pos(n.x + it.x, n.y + it.y, n.z);
  p.y += n.depth + d / 2 + 0.5;
  return { p, s: new Vector3(it.width, d, it.height) };
}

/** An item box's transform, whether it is a ghost slot, and its material (the item color). */
export type ItemState = ItemTransform & { ghost: boolean, material: Material };

/**
 * Current transform of every item box, by {@link itemKey}: the starting point
 * of the next transition. Ghost slots are marked so removed items can fade.
 */
export function itemSnapshot(r: R): Map<string, ItemState> {
  const out = new Map<string, ItemState>();
  // read back from the meshes, so a change mid-transition starts where the boxes are
  for (const { mesh, keys, ghost, leaving } of r.itemMeshes) {
    if (leaving) continue;
    const material = mesh.material as Material;
    keys.forEach((k, i) => {
      mesh.getMatrixAt(i, r._tmpMatrix);
      const p = new Vector3();
      const s = new Vector3();
      r._tmpMatrix.decompose(p, r._tmpQuat, s);
      out.set(k, { p, s, ghost, material });
    });
  }
  return out;
}

/**
 * Items that were in the previous scene but are gone from this one (popped,
 * dequeued, removed): kept in their own meshes, one per item color, so a
 * transition can shrink them away.
 */
export function addLeavingItems(r: R, prev: Map<string, ItemState>) {
  const present = new Set<string>();
  for (const { keys } of r.itemMeshes) for (const k of keys) present.add(k);
  const byMaterial = new Map<Material, [string, ItemState][]>();
  for (const entry of prev) {
    const [k, t] = entry;
    if (present.has(k) || t.ghost) continue;
    // a material the renderer no longer keeps (a disposed per-mesh one) falls back to the shared item color
    const material = isShared(r, t.material) ? t.material : r.itemMaterial;
    let list = byMaterial.get(material);
    if (!list) byMaterial.set(material, (list = []));
    list.push(entry);
  }
  for (const [material, gone] of byMaterial) {
    const mesh = new InstancedMesh(r.geometries.get('box')!, material, gone.length);
    mesh.frustumCulled = false;
    mesh.userData = { type: 'items', entries: [] };
    const keys: string[] = [];
    const targets: ItemTransform[] = [];
    gone.forEach(([k, t], i) => {
      r._tmpMatrix.compose(t.p, r._tmpQuat.identity(), t.s);
      mesh.setMatrixAt(i, r._tmpMatrix);
      keys.push(k);
      targets.push({ p: t.p, s: t.s });
    });
    mesh.instanceMatrix.needsUpdate = true;
    r.root.add(mesh);
    r.disposables.push(mesh);
    // shrinks away on its own clock (tweenLeaving), so later item updates don't cut it short
    r.itemMeshes.push({ mesh, keys, targets, ghost: false, leaving: true, start: -1, duration: r.options.transition });
  }
}

/**
 * Move the item boxes part way (`k` from 0 to 1) from their previous
 * transforms to their targets. New items grow in place; leaving items shrink away.
 */
export function tweenItems(r: R, from: Map<string, ItemTransform>, k: number) {
  const p = r._tmpPos;
  const s = r._tmpScale;
  for (const { mesh, keys, targets, leaving } of r.itemMeshes) {
    if (leaving) continue;
    keys.forEach((key, i) => {
      const t = targets[i];
      const f = from.get(key);
      if (f) {
        p.lerpVectors(f.p, t.p, k);
        s.lerpVectors(f.s, t.s, k);
      } else {
        p.copy(t.p);
        s.copy(t.s).multiplyScalar(Math.max(k, 1e-3));
      }
      r._tmpMatrix.compose(p, r._tmpQuat.identity(), s);
      mesh.setMatrixAt(i, r._tmpMatrix);
    });
    instancesMoved(mesh);
  }
}

/**
 * Shrink the items that left (dequeued, popped, removed) over their own
 * transition, then dispose their mesh.
 * @param now  ms, the frame clock
 */
export function tweenLeaving(r: R, now: number) {
  let finished: Set<Object3D> | null = null;
  for (const m of r.itemMeshes) {
    if (!m.leaving) continue;
    if (m.start == null || m.start < 0) m.start = now;
    const duration = m.duration ?? r.options.transition;
    const k = duration > 0 ? easeInOutCubic(clamp((now - m.start) / duration, 0, 1)) : 1;
    m.keys.forEach((_, i) => {
      const t = m.targets[i];
      r._tmpMatrix.compose(t.p, r._tmpQuat.identity(), r._tmpScale.copy(t.s).multiplyScalar(Math.max(1 - k, 1e-3)));
      m.mesh.setMatrixAt(i, r._tmpMatrix);
    });
    instancesMoved(m.mesh);
    if (k >= 1) {
      disposeObject(r, m.mesh);
      (finished ??= new Set()).add(m.mesh);
    }
  }
  if (finished) {
    const done = finished;
    r.itemMeshes = r.itemMeshes.filter((m) => !done.has(m.mesh));
    r.disposables = r.disposables.filter((o) => !done.has(o));
  }
}

/**
 * Whether a node's items (queue slots, stack frames, tree nodes) stand at a
 * right angle on top of its base box: an `orthogonal` queue, stack or tree,
 * and only under the perspective camera (the top view would show just their
 * edges). The base box itself always lies flat on the layer plane.
 */
export function isUpright(r: R, n: PositionedNode) {
  return Boolean(n.orthogonal) && r.camera === r.persp;
}

/**
 * @param m  materials owned by the renderer, not by one mesh
 */
export function isShared(r: R, m: Material) {
  return m === r.nodeMaterial || m === r.itemMaterial || m === r.ghostMaterial || r.materials.get(m.name) === m
    || r.itemColorMaterials.get(m.userData?.itemColor) === m;
}

/**
 * Detach an object and free what it owns: its geometry and material unless the
 * renderer shares them, the label texture, and the GPU instance buffers of an
 * InstancedMesh (released only by `dispose()`).
 */
export function disposeObject(r: R, obj: Object3D) {
  obj.removeFromParent();
  const o = obj as any;
  // sprites share one geometry module-wide; node, item and arrow geometries are the renderer's
  const sharedGeometry = obj instanceof Sprite || r.geometries.has(o.userData?.shape) || o.geometry === r.arrowGeometry || o.geometry === r.particleGeometry || (obj instanceof InstancedMesh && (o.userData.type === 'nodes' || o.userData.type === 'items'));
  if (o.geometry && !sharedGeometry) o.geometry.dispose?.();
  if (o.material && !isShared(r, o.material)) {
    if (o.material.map) o.material.map.dispose?.();
    o.material.dispose?.();
  }
  if (obj instanceof InstancedMesh) obj.dispose();
}

export function clearRoot(r: R) {
  for (const obj of r.disposables) disposeObject(r, obj);
  r.disposables = [];
  r.itemObjects = [];
  r.itemMeshes = [];
  r.badges = new Map();
  for (const g of r.layerGroups.values()) g.removeFromParent();
  r.layerGroups = new Map();
}
