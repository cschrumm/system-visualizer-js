// SPDX-License-Identifier: Apache-2.0
import { CanvasTexture, Sprite, SpriteMaterial, SRGBColorSpace } from 'three';

/**
 * Canvas label sprite.
 */
export function makeLabelSprite(text: string, opts: { color: string, background?: string, font?: string, scale?: number }) {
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
  // toneMapped: false keeps the text and badge colors exact when the renderer tone maps
  const material = new SpriteMaterial({ map: texture, transparent: true, depthTest: false, toneMapped: false });
  const sprite = new Sprite(material);
  const scale = opts.scale ?? 0.5;
  sprite.scale.set(w * scale, h * scale, 1);
  sprite.renderOrder = 10;
  return sprite;
}
