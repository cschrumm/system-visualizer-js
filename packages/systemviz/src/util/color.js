// SPDX-License-Identifier: Apache-2.0

/**
 * Tiny color helpers so the core does not depend on three.js for color math.
 * Colors are handled as `#rrggbb` strings externally and `[r, g, b]` (0..1) internally.
 */

import { clamp } from './math.js';

/** @type {Record<string, string>} */
const NAMED = {
  white: '#ffffff', black: '#000000', red: '#ef4444', green: '#22c55e', blue: '#3b82f6', yellow: '#eab308',
  orange: '#f97316', purple: '#a855f7', pink: '#ec4899', gray: '#9ca3af', grey: '#9ca3af', cyan: '#06b6d4',
  teal: '#14b8a6', amber: '#f59e0b', lime: '#84cc16', indigo: '#6366f1', violet: '#8b5cf6', slate: '#64748b',
};

/**
 * Parse a color string (`#rgb`, `#rrggbb`, `rgb(r,g,b)`, named) into [r, g, b] in 0..1.
 * @param {string | number | [number, number, number] | undefined | null} input
 * @returns {[number, number, number]}
 */
export function parseColor(input) {
  if (input == null) return [0.5, 0.5, 0.5];
  if (Array.isArray(input)) return [input[0], input[1], input[2]];
  if (typeof input === 'number') {
    return [((input >> 16) & 255) / 255, ((input >> 8) & 255) / 255, (input & 255) / 255];
  }
  let s = String(input).trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s];
  if (s[0] === '#') {
    const hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      return [parseInt(hex[0] + hex[0], 16) / 255, parseInt(hex[1] + hex[1], 16) / 255, parseInt(hex[2] + hex[2], 16) / 255];
    }
    if (hex.length >= 6) {
      return [parseInt(hex.slice(0, 2), 16) / 255, parseInt(hex.slice(2, 4), 16) / 255, parseInt(hex.slice(4, 6), 16) / 255];
    }
  }
  const m = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/);
  if (m) return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255];
  return [0.5, 0.5, 0.5];
}

/**
 * @param {[number, number, number]} rgb
 * @returns {string}
 */
export function toHex(rgb) {
  const h = (v) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0');
  return `#${h(rgb[0])}${h(rgb[1])}${h(rgb[2])}`;
}

/**
 * @param {[number, number, number]} rgb
 * @returns {number} 0xRRGGBB
 */
export function toInt(rgb) {
  return (Math.round(rgb[0] * 255) << 16) | (Math.round(rgb[1] * 255) << 8) | Math.round(rgb[2] * 255);
}

/**
 * Mix two colors. t = 0 returns a, t = 1 returns b.
 * @param {string | [number, number, number]} a
 * @param {string | [number, number, number]} b
 * @param {number} t
 * @returns {string}
 */
export function mix(a, b, t) {
  const ca = parseColor(a);
  const cb = parseColor(b);
  t = clamp(t, 0, 1);
  return toHex([ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t]);
}

/**
 * Lighten (t > 0) or darken (t < 0) a color.
 * @param {string} color
 * @param {number} t -1..1
 */
export function shade(color, t) {
  return t >= 0 ? mix(color, '#ffffff', t) : mix(color, '#000000', -t);
}

/**
 * Relative luminance (0..1) used to pick readable label colors.
 * @param {string} color
 */
export function luminance(color) {
  const [r, g, b] = parseColor(color);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Label text color that stays readable on a fill: dark on light fills, white on dark ones.
 * @param {string} fill
 */
export function labelTextColor(fill) {
  return luminance(fill) > 0.55 ? '#0f172a' : '#ffffff';
}

/** CSS color keywords understood by three.js `Color.set()`. */
export const CSS_COLORS = new Set(`aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse
chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange
darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue
firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender
lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen
lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple
mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive
olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red
rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal
thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen`.split(/\s+/));

/**
 * Whether three.js `Color.set()` understands a value: `#rgb`, `#rrggbb`, `rgb()`, `hsl()`, a CSS color name or a 0xRRGGBB number.
 * @param {any} v
 */
export function isColorValue(v) {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v <= 0xffffff;
  if (typeof v !== 'string') return false;
  const s = v.trim().toLowerCase();
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s) || /^(rgb|hsl)a?\(\s*[\d.%]+(\s*,\s*|\s+)[\d.%]+(\s*,\s*|\s+)[\d.%]+(\s*[,/]\s*[\d.%]+)?\s*\)$/.test(s) || CSS_COLORS.has(s);
}
