// SPDX-License-Identifier: Apache-2.0

let counter = 0;

/**
 * Generate a unique id with an optional prefix. Ids are only unique per page lifetime.
 * @param {string} [prefix]
 */
export function uid(prefix = 'id') {
  counter += 1;
  return `${prefix}_${counter.toString(36)}`;
}

/** Reset the counter (tests only). */
export function resetIds() {
  counter = 0;
}

/**
 * Convert `long-running` / `long_running` style keys to camelCase.
 * @param {string} key
 */
export function camelCase(key) {
  return key.replace(/[-_]+([a-zA-Z0-9])/g, (_, c) => c.toUpperCase());
}
