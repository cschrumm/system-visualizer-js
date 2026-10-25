// SPDX-License-Identifier: Apache-2.0

/**
 * Map coordinates laid out top-down to the requested flow direction
 * (W and H are the top-down width and height).
 * @param {string} direction
 * @param {number} W
 * @param {number} H
 * @returns {(x: number, y: number) => { x: number, y: number }}
 */
export function makeTransform(direction, W, H) {
  switch (direction) {
    case 'RIGHT': return (x, y) => ({ x: y, y: x });
    case 'LEFT': return (x, y) => ({ x: H - y, y: x });
    case 'UP': return (x, y) => ({ x, y: H - y });
    default: return (x, y) => ({ x, y });
  }
}
