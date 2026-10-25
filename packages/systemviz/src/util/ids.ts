// SPDX-License-Identifier: Apache-2.0

let counter = 0;

/**
 * Generate a unique id with an optional prefix. Ids are only unique per page lifetime.
 */
export function uid(prefix: string = 'id'): string {
  counter += 1;
  return `${prefix}_${counter.toString(36)}`;
}

/**
 * Convert `long-running` / `long_running` style keys to camelCase.
 */
export function camelCase(key: string): string {
  return key.replace(/[-_]+([a-zA-Z0-9])/g, (_, c: string) => c.toUpperCase());
}
