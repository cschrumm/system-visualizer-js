// SPDX-License-Identifier: Apache-2.0

/**
 * Whether `el` is a `<canvas>` element. Checks the tag name rather than
 * `instanceof`, so canvases from other realms (iframes, jsdom) are recognised too.
 */
export function isCanvas(el: unknown): el is HTMLCanvasElement {
  return el != null && typeof el === 'object' && (el as { tagName?: unknown }).tagName === 'CANVAS';
}
