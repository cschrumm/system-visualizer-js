// SPDX-License-Identifier: Apache-2.0
import { stackMicroLayout, queueMicroLayout } from './index.js';

/**
 * Whether a kind lays out its items like a queue or a stack: it grows with its
 * items (so the scene needs a relayout) and its items can stand upright
 * (`orthogonal`). True for the built-ins and for custom kinds reusing their layouts.
 * @param {{ layout?: any } | undefined} kind
 */
export function isStackOrQueueKind(kind) {
  return kind?.layout === stackMicroLayout || kind?.layout === queueMicroLayout;
}
