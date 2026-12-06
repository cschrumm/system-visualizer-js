// SPDX-License-Identifier: Apache-2.0
import { clamp } from '../util/math.js';

/**
 * How long an operation really takes ("sim time", ms): a single figure or a
 * `[min, max]` range sampled per particle.
 */
export type Latency = number | [number, number];

/**
 * Maps sim time (how long an operation really takes) to screen time (how long
 * its particle takes to cross an edge), both in milliseconds.
 *
 * - `log`: one decade of sim time is a fixed step of screen time, so 1 ms,
 *   10 ms, 100 ms and 1 s are each visibly distinct. The default.
 * - `linear`: true ratios, `screen = sim * factor`.
 * - `clamp`: sim time used as-is, clamped to `minTravel..maxTravel`.
 * - a function: full control.
 */
export type TimeScaleOption =
  | 'log'
  | 'linear'
  | 'clamp'
  | { mode: 'log'; domain?: [number, number] }
  | { mode: 'linear'; factor?: number; max?: number }
  | { mode: 'clamp' }
  | ((simMs: number) => number);

export type TimeScale = (simMs: number) => number;

/** shortest screen time in linear mode: one frame */
const FRAME = 16;
const DEFAULT_DOMAIN: [number, number] = [1, 10_000];

function fail(message: string): never {
  throw new TypeError(`traffic.timeScale: ${message}`);
}

/** Build the sim-time to screen-time function for a `traffic.timeScale` option. */
export function createTimeScale(option: TimeScaleOption | undefined, range: { minTravel: number; maxTravel: number }): TimeScale {
  const { minTravel, maxTravel } = range;
  if (typeof option === 'function') return option;
  const spec: { mode?: unknown; domain?: unknown; factor?: unknown; max?: unknown } =
    option == null ? { mode: 'log' } : typeof option === 'string' ? { mode: option } : option;
  if (typeof spec !== 'object' || Array.isArray(spec)) fail('expected "log", "linear", "clamp", an object with a mode, or a function');

  switch (spec.mode) {
    case 'log': {
      const domain = spec.domain ?? DEFAULT_DOMAIN;
      if (!Array.isArray(domain) || domain.length !== 2 || !domain.every((v) => typeof v === 'number' && Number.isFinite(v))) fail('domain must be a [min, max] pair of numbers');
      const [lo, hi] = domain as [number, number];
      if (!(lo > 0) || !(hi > lo)) fail('domain must satisfy 0 < min < max');
      const span = Math.log(hi / lo);
      return (simMs) => minTravel + (maxTravel - minTravel) * clamp(Math.log(Math.max(simMs, lo) / lo) / span, 0, 1);
    }
    case 'linear': {
      const factor = spec.factor ?? 1;
      if (typeof factor !== 'number' || !(factor > 0) || !Number.isFinite(factor)) fail('factor must be a positive number');
      const max = spec.max;
      if (max != null && (typeof max !== 'number' || !(max >= FRAME))) fail(`max must be a number of at least ${FRAME}`);
      const cap = typeof max === 'number' ? max : Infinity;
      return (simMs) => clamp(simMs * (factor as number), FRAME, cap);
    }
    case 'clamp':
      return (simMs) => clamp(simMs, minTravel, maxTravel);
    default:
      return fail(`unknown mode ${JSON.stringify(spec.mode)} (expected log, linear or clamp)`);
  }
}

/** True for a valid latency: a non-negative number or an ordered `[min, max]` pair of them. */
export function isLatency(value: unknown): value is Latency {
  const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (Array.isArray(value)) return value.length === 2 && ok(value[0]) && ok(value[1]) && value[0] <= value[1];
  return ok(value);
}

/** One sim-time figure from a latency: the number itself, or a uniform sample of the range. */
export function sampleLatency(latency: Latency, random: () => number): number {
  return Array.isArray(latency) ? latency[0] + (latency[1] - latency[0]) * random() : latency;
}
