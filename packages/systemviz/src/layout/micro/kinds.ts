// SPDX-License-Identifier: Apache-2.0
import { stackMicroLayout, queueMicroLayout, treeMicroLayout } from './index.js';

/**
 * Whether a kind lays out its items like a queue or a stack. True for the
 * built-ins and for custom kinds reusing their layouts.
 */
export function isStackOrQueueKind(kind: { layout?: any } | undefined) {
  return kind?.layout === stackMicroLayout || kind?.layout === queueMicroLayout;
}

/**
 * Whether a kind's items can stand upright on its base box (`orthogonal`):
 * queues, stacks and trees, and custom kinds reusing their layouts. These
 * kinds also grow with their items, so a size change needs a relayout.
 */
export function canStandUpright(kind: { layout?: any } | undefined) {
  return isStackOrQueueKind(kind) || kind?.layout === treeMicroLayout;
}
