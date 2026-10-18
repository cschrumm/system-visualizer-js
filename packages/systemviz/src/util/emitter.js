// SPDX-License-Identifier: Apache-2.0

/**
 * Minimal typed event emitter used throughout systemviz.
 * Listeners are called synchronously in registration order.
 *
 * @template {Record<string, any>} [Events=Record<string, any>]
 */
export class Emitter {
  constructor() {
    /** @type {Map<string, Set<(payload: any) => void>>} */
    this._listeners = new Map();
  }

  /**
   * Subscribe to an event. Returns an unsubscribe function.
   * @template {keyof Events & string} K
   * @param {K} type
   * @param {(payload: Events[K]) => void} fn
   * @returns {() => void}
   */
  on(type, fn) {
    let set = this._listeners.get(type);
    if (!set) {
      set = new Set();
      this._listeners.set(type, set);
    }
    set.add(fn);
    return () => this.off(type, fn);
  }

  /**
   * Subscribe once.
   * @template {keyof Events & string} K
   * @param {K} type
   * @param {(payload: Events[K]) => void} fn
   * @returns {() => void}
   */
  once(type, fn) {
    const off = this.on(type, (p) => {
      off();
      fn(p);
    });
    return off;
  }

  /**
   * @template {keyof Events & string} K
   * @param {K} type
   * @param {(payload: Events[K]) => void} fn
   */
  off(type, fn) {
    this._listeners.get(type)?.delete(fn);
  }

  /**
   * @template {keyof Events & string} K
   * @param {K} type
   * @param {Events[K]} [payload]
   * @returns {boolean} whether any listener was called
   */
  emit(type, payload) {
    const set = this._listeners.get(type);
    if (!set || set.size === 0) return false;
    for (const fn of [...set]) fn(payload);
    return true;
  }

  /** Remove every listener. */
  clear() {
    this._listeners.clear();
  }
}
