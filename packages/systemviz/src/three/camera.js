// SPDX-License-Identifier: Apache-2.0
import { Vector3 } from 'three';
import { boundsInfo } from '../layout/scene.js';
import { easeInOutCubic, clamp } from '../util/math.js';
import { markPicked } from './input.js';

/**
 * Camera behaviour of the three.js renderer: fitting, the home view, fly-to
 * tweens, the pick stack, resizing, switching cameras and OrbitControls.
 */
/** @typedef {import('./index.js').ThreeRendererInstance} R */
/** @typedef {import('../layout/scene.js').PositionedScene} PositionedScene */
/** @typedef {import('../layout/scene.js').PositionedNode} PositionedNode */
/** @typedef {import('three').Object3D} Object3D */

/**
 * Offset of the top view from the point it looks at. The camera sits a hair to the
 * +z side of straight overhead, so the view direction never lines up with the +y up
 * vector: screen-up is then -z, and OrbitControls starts on a defined azimuth.
 */
export const TOP_VIEW = new Vector3(0, 2000, 0.02);

/**
 * Frame the whole scene with both cameras; also forgets the user's own view.
 * @param {R} r
 */
export function fit(r) {
  if (!r.scene) {
    r._fitRequested = true;
    return;
  }
  r._userMoved = false;
  r._savedTargets.clear();
  // the top view is centered on the origin, so it spans the farther side of the scene each way
  const bounds = r.scene.bounds;
  const margin = 1.15;
  const aspect = r.width / r.height;
  let halfW = Math.max(0.5, Math.abs(bounds.minX), Math.abs(bounds.maxX)) * margin;
  let halfH = Math.max(0.5, Math.abs(bounds.minY), Math.abs(bounds.maxY)) * margin;
  if (halfW / halfH < aspect) halfW = halfH * aspect;
  else halfH = halfW / aspect;
  r.ortho.left = -halfW;
  r.ortho.right = halfW;
  r.ortho.top = halfH;
  r.ortho.bottom = -halfH;
  r._camTween = null;
  const home = homeView(r);
  applyView(r, r.ortho, home.target, home.ortho, 1);
  applyView(r, r.persp, home.target, home.persp, r.persp.zoom);
}

/**
 * Camera positions of the fitted overview (the frustum is set by `fit()`). Both
 * cameras look at the scene origin (0, 0), at the middle height of the layers.
 * @param {R} r
 */
export function homeView(r) {
  const b = boundsInfo(/** @type {PositionedScene} */ (r.scene).bounds);
  const target = r._pos(0, 0, b.cz);
  const margin = 1.15;
  const bounds = /** @type {PositionedScene} */ (r.scene).bounds;
  // the perspective camera looks down at 45 degrees from the front: back it off
  // until every corner of the scene's box (node tops included) is in view
  const tan = Math.tan((r.persp.fov * Math.PI) / 360);
  const aspect = r.width / r.height || 1;
  const dir = new Vector3(0, Math.SQRT1_2, Math.SQRT1_2);
  const up = new Vector3(0, Math.SQRT1_2, -Math.SQRT1_2);
  const corner = new Vector3();
  let dist = 1;
  for (const x of [bounds.minX, bounds.maxX]) {
    for (const y of [bounds.minY, bounds.maxY]) {
      for (const e of [r._elev(bounds.minZ), r._elev(bounds.maxZ) + 60]) {
        corner.set(x, e, y).sub(target);
        const ahead = corner.dot(dir);
        dist = Math.max(dist, ahead + (Math.abs(corner.x) * margin) / (tan * aspect), ahead + (Math.abs(corner.dot(up)) * margin) / tan);
      }
    }
  }
  const offset = dist * Math.SQRT1_2;
  return {
    target,
    ortho: target.clone().add(TOP_VIEW),
    persp: target.clone().add(new Vector3(0, offset, offset)),
  };
}

/**
 * @param {R} r
 * @param {any} camera
 * @param {Vector3} target
 * @param {Vector3} position
 * @param {number} zoom
 */
export function applyView(r, camera, target, position, zoom) {
  camera.position.copy(position);
  camera.zoom = zoom;
  camera.lookAt(target);
  camera.updateProjectionMatrix();
  if (camera !== r.camera) {
    r._savedTargets.set(camera, target.clone());
    return;
  }
  r._camTarget.copy(target);
  if (r.controls) {
    r.controls.target?.copy?.(target);
    r.controls.update?.();
  }
}

/**
 * Move the active camera to a view, animated over `transition` ms.
 * @param {R} r
 * @param {Vector3} target
 * @param {Vector3} position
 * @param {number} zoom
 * @param {boolean} [animate]
 */
export function moveCamera(r, target, position, zoom, animate = true) {
  const camera = r.camera;
  if (!animate || r.options.transition <= 0) {
    r._camTween = null;
    applyView(r, camera, target, position, zoom);
    return;
  }
  r._camTween = {
    camera,
    fromPos: camera.position.clone(),
    toPos: position.clone(),
    fromTarget: (r.controls?.target ?? r._camTarget).clone(),
    toTarget: target.clone(),
    fromZoom: camera.zoom,
    toZoom: zoom,
    start: -1,
    duration: r.options.transition,
  };
}

/**
 * @param {R} r
 * @param {number} now
 */
export function tickCamera(r, now) {
  const tw = r._camTween;
  if (!tw) return;
  if (tw.camera !== r.camera) {
    r._camTween = null;
    return;
  }
  if (tw.start < 0) tw.start = now;
  const t = clamp((now - tw.start) / tw.duration, 0, 1);
  const k = easeInOutCubic(t);
  const target = tw.fromTarget.clone().lerp(tw.toTarget, k);
  const pos = tw.fromPos.clone().lerp(tw.toPos, k);
  applyView(r, tw.camera, target, pos, tw.fromZoom + (tw.toZoom - tw.fromZoom) * k);
  if (t >= 1) r._camTween = null;
}

/**
 * Point the active camera at a picked node: the top view centers and zooms
 * on it, the perspective camera keeps its viewing direction and moves closer.
 * @param {R} r
 * @param {{ id: string, x: number, y: number, z: number, world?: Vector3 }} pick
 * @param {boolean} [animate]
 */
export function focusCamera(r, pick, animate = true) {
  if (!r.scene) return;
  const n = r.scene.nodeById.get(pick.id) ?? r.scene.groupById.get(pick.id);
  if (n) Object.assign(pick, { x: n.x, y: n.y, z: n.z });
  const size = Math.max(n?.width ?? 0, n?.height ?? 0, 40);
  const extent = size * 4;
  const target = r._pos(pick.x, pick.y, pick.z);
  pick.world = target.clone();
  // both cameras keep the angle the user orbited to
  const dir = r.camera.position.clone().sub(r.controls?.target ?? r._camTarget);
  if (r.camera === r.ortho) {
    const zoom = Math.max(1, Math.min(r.ortho.right - r.ortho.left, r.ortho.top - r.ortho.bottom) / extent);
    if (dir.lengthSq() < 1e-6) dir.copy(TOP_VIEW);
    moveCamera(r, target, target.clone().add(dir.normalize().multiplyScalar(TOP_VIEW.length())), zoom, animate);
    return;
  }
  if (dir.lengthSq() < 1e-6) dir.set(0, 0.75, 0.75);
  const dist = extent / 2 / Math.tan((r.persp.fov * Math.PI) / 360);
  moveCamera(r, target, target.clone().add(dir.normalize().multiplyScalar(dist)), r.persp.zoom, animate);
}

/**
 * After a relayout or a layer change, shift the camera by however far the
 * focused node moved. Orbit angle, distance and zoom stay as the user left them,
 * and nothing moves when the node stayed put (live updates rebuild the scene often).
 * @param {R} r
 * @param {boolean} [animate]
 */
export function followPick(r, animate = false) {
  const pick = r.picks[r.picks.length - 1];
  if (!pick || !r.scene) return;
  const n = r.scene.nodeById.get(pick.id) ?? r.scene.groupById.get(pick.id);
  if (!n) return;
  Object.assign(pick, { x: n.x, y: n.y, z: n.z });
  const now = r._pos(n.x, n.y, n.z);
  if (!pick.world) {
    pick.world = now;
    return;
  }
  const delta = now.clone().sub(pick.world);
  pick.world = now;
  if (delta.lengthSq() < 1e-6) return;
  const tw = r._camTween;
  if (tw && tw.camera === r.camera) {
    // still flying there: retarget the flight
    tw.toPos.add(delta);
    tw.toTarget.add(delta);
    return;
  }
  const target = (r.controls?.target ?? r._camTarget).clone().add(delta);
  moveCamera(r, target, r.camera.position.clone().add(delta), r.camera.zoom, animate);
}

/**
 * Fly back to the fitted overview.
 * @param {R} r
 */
export function homeCamera(r) {
  if (!r.scene) return;
  const home = homeView(r);
  moveCamera(r, home.target, r.camera === r.ortho ? home.ortho : home.persp, r.camera === r.ortho ? 1 : r.persp.zoom);
}

/**
 * Focus a node and push it onto the pick list.
 * @param {R} r
 * @param {string} id
 * @returns {string[]} the pick list (ids)
 */
export function pushPick(r, id) {
  const n = r.scene?.nodeById.get(id) ?? r.scene?.groupById.get(id);
  if (!n) return r.picks.map((p) => p.id);
  if (r.picks[r.picks.length - 1]?.id !== id) r.picks.push({ id, x: n.x, y: n.y, z: n.z });
  markPicked(r);
  r._userMoved = true;
  focusCamera(r, r.picks[r.picks.length - 1]);
  return r.picks.map((p) => p.id);
}

/**
 * Drop the last pick and return to the previous one (or the overview).
 * @param {R} r
 * @returns {string[]} the pick list (ids)
 */
export function popPick(r) {
  r.picks.pop();
  const prev = r.picks[r.picks.length - 1];
  if (prev) focusCamera(r, prev);
  else {
    r._userMoved = false;
    homeCamera(r);
  }
  return r.picks.map((p) => p.id);
}

/**
 * Clear the pick list and return to the overview.
 * @param {R} r
 */
export function clearPicks(r) {
  r.picks.length = 0;
  r._userMoved = false;
  homeCamera(r);
  return [];
}

/** @param {R} r */
export function resize(r) {
  const c = r.ctx.container;
  if (!c) return;
  const w = c.clientWidth || r.width;
  const h = c.clientHeight || r.height;
  if (w === r.width && h === r.height) return;
  r.width = w;
  r.height = h;
  r.renderer?.setSize?.(w, h, false);
  r.persp.aspect = w / h;
  r.persp.updateProjectionMatrix();
  if (!r._userMoved) {
    r.fit();
    return;
  }
  // keep the user's view: the top view keeps its vertical extent and widens or narrows
  const halfH = (r.ortho.top - r.ortho.bottom) / 2;
  r.ortho.left = -halfH * (w / h);
  r.ortho.right = halfH * (w / h);
  r.ortho.updateProjectionMatrix();
}

/**
 * @param {R} r
 * @param {'orthographic' | 'perspective'} kind
 */
export function setCamera(r, kind) {
  const next = kind === 'perspective' ? r.persp : r.ortho;
  if (next === r.camera) return;
  // each camera keeps its own view: remember where this one looks, restore the other's
  r._savedTargets.set(r.camera, (r.controls?.target ?? r._camTarget).clone());
  r._camTween = null;
  r.camera = next;
  if (r.controls) r.controls.object = next;
  // orthogonal queue and stack items stand up only in the perspective view
  if (r.scene?.nodes.some((n) => n.orthogonal)) r.setScene(r.scene, { animate: false });
  if (!r.scene) return;
  const saved = r._savedTargets.get(next);
  if (!saved) {
    r.fit();
    return;
  }
  applyView(r, next, saved, next.position.clone(), next.zoom);
  // a node picked with the other camera: look at it from this one too
  const pick = r.picks[r.picks.length - 1];
  if (pick?.world && pick.world.distanceToSquared(saved) > 1e-6) focusCamera(r, pick, false);
}

/** @param {R} r */
export async function setupControls(r) {
  let Controls = r.options.controls;
  if (Controls === true) {
    const mod = await import('three/addons/controls/OrbitControls.js');
    Controls = mod.OrbitControls;
  }
  if (!Controls || !r.domElement) return;
  r.controls = new Controls(r.camera, r.domElement);
  // the feel of the three.js OrbitControls demos: drags keep gliding briefly after release
  r.controls.enableDamping = true;
  r.controls.dampingFactor = 0.08;
  r.controls.rotateSpeed = 0.8;
  r.controls.zoomSpeed = 0.9;
  // the controls swivel around the point the camera looks at (the origin or the pick);
  // panning would move that point, so it is opt-in
  r.controls.enablePan = Boolean(r.options.pan);
  // the controls load asynchronously: the scene may already be framed, so pivot on that view
  if (r._camTarget) {
    r.controls.target?.copy?.(r._camTarget);
    r.controls.update?.();
  }
  // the user takes over: cancel fly-tos and keep their view from now on
  r.controls.addEventListener?.('start', () => {
    r._userMoved = true;
    r._camTween = null;
  });
}
