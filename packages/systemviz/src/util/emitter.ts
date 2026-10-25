// SPDX-License-Identifier: Apache-2.0

/**
 * Minimal typed event emitter used throughout systemviz.
 * Listeners are called synchronously in registration order.
 */
export class Emitter<Events extends Record<string, any> = Record<string, any>> {
  _listeners: Map<string, Set<(payload: any) => void>> = new Map();

  /**
   * Subscribe to an event. Returns an unsubscribe function.
   */
  on<K extends keyof Events & string>(type: K, fn: (payload: Events[K]) => void): () => void {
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
   */
  once<K extends keyof Events & string>(type: K, fn: (payload: Events[K]) => void): () => void {
    const off = this.on(type, (p) => {
      off();
      fn(p);
    });
    return off;
  }

  off<K extends keyof Events & string>(type: K, fn: (payload: Events[K]) => void): void {
    this._listeners.get(type)?.delete(fn);
  }

  /**
   * @returns whether any listener was called
   */
  emit<K extends keyof Events & string>(type: K, payload?: Events[K]): boolean {
    const set = this._listeners.get(type);
    if (!set || set.size === 0) return false;
    for (const fn of [...set]) fn(payload);
    return true;
  }

  /** Remove every listener. */
  clear(): void {
    this._listeners.clear();
  }
}
