// SPDX-License-Identifier: Apache-2.0

/**
 * Shared layout types. Every engine (built-in or adapter) speaks this vocabulary;
 * adapters translate it to the engine's own option names.
 *
 * Coordinates: `x`/`y` are always the **center** of a rectangle, `y` grows
 * downwards (screen space), `z` is the elevation of a layer plane.
 */

import type { NodeModel, PortModel } from '../model/normalize.js';
import type { KindDefinition, Registry } from '../registry.js';
import type { PositionedItem, PositionedScene } from './scene.js';

export interface LayoutNode {
  id: string;
  width: number;
  height: number;
  /** pinned center (honoured by the manual engine and by `pinned`) */
  x?: number;
  y?: number;
  pinned?: boolean;
  weight?: number;
  ports?: PortModel[];
  /** the model element behind this node (node or collapsed group) */
  data?: any;
}

export interface LayoutEdge {
  id: string;
  from: string;
  to: string;
  weight?: number;
  fromPort?: string;
  toPort?: string;
  data?: any;
}

export type LayoutGraph = { nodes: LayoutNode[], edges: LayoutEdge[] };

/**
 * Layout vocabulary shared by all engines. World units; `scale` multiplies everything at the end.
 */
export interface LayoutOptions {
  /** registered engine id (layered, tree, grid, force, manual, ...) */
  engine: string;
  direction: 'DOWN' | 'RIGHT' | 'UP' | 'LEFT';
  routing: 'orthogonal' | 'straight' | 'polyline';
  /** `joint` (default) lays the union of all layers out once and splits by z so nodes stay aligned across planes; `independent` lays every layer out on its own, centred on the origin */
  strategy: 'independent' | 'joint';
  /** gap between nodes in the same rank / row */
  nodeGap: number;
  /** gap between ranks / rows */
  rankGap: number;
  /** gap between parallel edge segments */
  edgeGap: number;
  /** inner padding of groups and layers */
  padding: number;
  /** vertical distance between layer planes (z) */
  layerGap: number;
  /** global multiplier applied to the final scene */
  scale: number;
  /** space reserved for a group label */
  headerHeight?: number;
  /** deterministic seed for randomised engines */
  seed?: number;
  /** grid engine */
  columns?: number;
  /** force / ordering iterations */
  iterations?: number;
  /** layered: pull nodes towards their successors */
  compact?: boolean;
  /** default for nodes' `uprightHeight`: how tall `orthogonal` items may stand before they shrink (default 0.7 × layerGap) */
  uprightHeight?: number;
  /** default for nodes' `uprightMinScale`: the smallest item scale, 0–1 (default 0.4) */
  uprightMinScale?: number;
  /** passed through to adapters untouched */
  engineOptions?: Record<string, any>;
}

/** center-based rectangle */
export type Rect = { x: number, y: number, width: number, height: number };

export interface LayoutResult {
  nodes: Map<string, Rect>;
  /** optional bend points produced by the engine (excluding end points) */
  edges?: Map<string, { points: { x: number, y: number }[] }>;
  width: number;
  height: number;
  /** rank index per node for layered / tree engines */
  ranks?: Map<string, number>;
  /** extent of each rank along the main axis (after direction transform) */
  rankBands?: { start: number, end: number }[];
  meta?: Record<string, any>;
}

/**
 * A layout engine. `layout` may be synchronous or return a promise (workers, WASM, adapters).
 * `signal` is aborted when a newer layout supersedes this one.
 */
export interface LayoutEngine {
  id: string;
  layout: (graph: LayoutGraph, options: LayoutOptions, signal?: AbortSignal) => Promise<LayoutResult> | LayoutResult;
  /** e.g. ['ranks', 'ports', 'orthogonal'] */
  capabilities?: string[];
}

export interface RouteRequest {
  from: Rect & { id: string };
  to: Rect & { id: string };
  fromPort?: PortModel;
  toPort?: PortModel;
  /** bend hints from the engine (absolute coordinates) */
  via?: { x: number, y: number }[];
  options: LayoutOptions;
  fromRank?: number;
  toRank?: number;
  rankBands?: { start: number, end: number }[];
  /** index among parallel edges between the same pair */
  index?: number;
  /** number of parallel edges between the same pair */
  count?: number;
  selfLoop?: boolean;
}

/**
 * An edge router turns a route request into a 2D polyline (first point leaves
 * `from`, last point enters `to`).
 */
export interface Router {
  id: string;
  route: (req: RouteRequest) => { x: number, y: number }[];
}

/**
 * Runs after routing and may mutate or replace the positioned scene (edge
 * bundling, nudging, custom alignment ...).
 */
export interface PostProcessor {
  id: string;
  process: (scene: PositionedScene, ctx: { graph: any, options: LayoutOptions, registry: any }) => PositionedScene | void;
}

/**
 * Micro layout of a primitive: computes the node size and the positions of
 * its items (frames, slots, tree nodes) relative to the node center.
 */
export type MicroLayout = (
  node: NodeModel,
  /** `orthogonal`: the node's items stand upright, so it only needs a base under the column */
  ctx: { kind: KindDefinition, options: LayoutOptions, registry: Registry, orthogonal?: boolean },
) => {
  width: number,
  height: number,
  depth?: number,
  items?: PositionedItem[],
  meta?: Record<string, any>,
  /** height of the items' upright placements above the base box (see {@link PositionedItem.upright}) */
  rise?: number,
};
