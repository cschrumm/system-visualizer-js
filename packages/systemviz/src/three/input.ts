// SPDX-License-Identifier: Apache-2.0
import { Vector2, Raycaster } from 'three';
import type { Object3D } from 'three';
import type { ThreeRendererInstance as R } from './index.js';

/**
 * Pointer and keyboard input: hover, click-to-pick and Escape to go back.
 */

/** the renderer Escape applies to when several share a page */
let lastPicked: R | null = null;

/** @param r  the renderer the user picked in last */
export function markPicked(r: R) {
  lastPicked = r;
}

export function forgetPicked(r: R) {
  if (lastPicked === r) lastPicked = null;
}

const ray = new Raycaster();
const ndc = new Vector2();

/**
 * The node under a point of the canvas, in normalized device coordinates (-1
 * to 1, y up): the nearest node box, or the node owning the nearest item box
 * (an upright stack frame or queue slot counts as its node).
 */
export function pickAt(r: R, x: number, y: number): string | null {
  ndc.set(x, y);
  r.camera.updateMatrixWorld();
  ray.setFromCamera(ndc, r.camera);
  const owners = new Map<Object3D, (i: number) => string | undefined>();
  for (const { mesh, ids } of r.nodeMeshes) owners.set(mesh, (i) => ids[i]);
  for (const { mesh, leaving } of r.itemMeshes) {
    if (leaving || !mesh.visible) continue;
    const entries = mesh.userData.entries as { n: { id: string } }[];
    owners.set(mesh, (i) => entries[i]?.n.id);
  }
  for (const hit of ray.intersectObjects([...owners.keys()], false)) {
    const id = hit.instanceId != null ? owners.get(hit.object)?.(hit.instanceId) : undefined;
    if (id) return id;
  }
  return null;
}

export function setupPicking(r: R, el: HTMLCanvasElement) {
  const pick = (e: MouseEvent) => {
    const rect = el.getBoundingClientRect();
    return pickAt(r, ((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
  };
  let last = 0;
  el.addEventListener('pointermove', (e) => {
    // no hover raycasts while a button is down: the drag orbits the camera, keep it smooth
    if (e.buttons) return;
    const now = performance.now();
    if (now - last < 40) return;
    last = now;
    const id = pick(e);
    if (id !== r._hovered) {
      r._hovered = id;
      el.style.cursor = id ? 'pointer' : '';
      r.ctx.viz.hover(id);
    }
  });
  // a click that ends an orbit drag must not fly the camera
  let down = { x: 0, y: 0 };
  el.addEventListener('pointerdown', (e) => {
    down = { x: e.clientX, y: e.clientY };
  });
  el.addEventListener('click', (e) => {
    const id = pick(e);
    r.ctx.viz.select(id);
    const dragged = Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4;
    if (id && !dragged && r.picking) r.ctx.viz.focus(id);
  });
  const win = el.ownerDocument?.defaultView;
  if (!win) return;
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || lastPicked !== r || !r.picking || !r.picks.length) return;
    const t = e.target as any;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName ?? ''))) return;
    e.preventDefault();
    r.ctx.viz.unfocus();
  };
  win.addEventListener('keydown', onKey);
  r._removeKeyListener = () => win.removeEventListener('keydown', onKey);
}
