// SPDX-License-Identifier: Apache-2.0
import { Vector2, Raycaster } from 'three';

/**
 * Pointer and keyboard input: hover, click-to-pick and Escape to go back.
 */
/** @typedef {import('./index.js').ThreeRendererInstance} R */

/** @type {R | null} the renderer Escape applies to when several share a page */
let lastPicked = null;

/** @param {R} r  the renderer the user picked in last */
export function markPicked(r) {
  lastPicked = r;
}

/** @param {R} r */
export function forgetPicked(r) {
  if (lastPicked === r) lastPicked = null;
}

/**
 * @param {R} r
 * @param {HTMLCanvasElement} el
 */
export function setupPicking(r, el) {
  const ray = new Raycaster();
  const ndc = new Vector2();
  /** @param {PointerEvent} e */
  const pick = (e) => {
    const rect = el.getBoundingClientRect();
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, r.camera);
    const meshes = r.nodeMeshes.map((m) => m.mesh);
    const hits = ray.intersectObjects(meshes, false);
    if (!hits.length) return null;
    const hit = hits[0];
    const entry = r.nodeMeshes.find((m) => m.mesh === hit.object);
    return entry && hit.instanceId != null ? entry.ids[hit.instanceId] : null;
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
  /** @param {KeyboardEvent} e */
  const onKey = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || lastPicked !== r || !r.picking || !r.picks.length) return;
    const t = /** @type {any} */ (e.target);
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName ?? ''))) return;
    e.preventDefault();
    r.ctx.viz.unfocus();
  };
  win.addEventListener('keydown', onKey);
  r._removeKeyListener = () => win.removeEventListener('keydown', onKey);
}
