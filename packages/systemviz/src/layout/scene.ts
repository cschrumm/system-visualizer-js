// SPDX-License-Identifier: Apache-2.0

/**
 * The positioned scene is the renderer-independent output of the layout
 * pipeline. Every renderer (three.js, SVG, custom) consumes exactly this.
 */

import type { PortModel } from '../model/normalize.js';
import type { LayoutOptions } from './types.js';

export interface PositionedItem {
  id: string;
  label?: string;
  /** relative to the node center */
  x: number;
  /** relative to the node center */
  y: number;
  width: number;
  height: number;
  depth?: number;
  index?: number;
  /** for tree items */
  parent?: string;
  collapsed?: boolean;
  /** empty slot (queue capacity) rather than an item */
  ghost?: boolean;
  color?: string;
  data?: any;
  /** where the item stands when its node is `orthogonal` (see {@link UprightPlacement}) */
  upright?: UprightPlacement;
}

/**
 * Placement of an item standing at a right angle to its node's base box, used
 * by an `orthogonal` node in the 3D perspective view. The item lies in the
 * vertical plane through the node center.
 */
export interface UprightPlacement {
  /** offset from the node center along x */
  x: number;
  /** height of the item's bottom face above the base box's top face */
  rise: number;
  /** size along x */
  width: number;
  /** vertical size */
  height: number;
  /** size along y (towards the viewer) */
  depth: number;
}

export interface ResolvedNodeStyle {
  color: string;
  shape: string;
  opacity?: number;
  /** fill of the node's items (queue slots, stack frames, tree nodes); the theme's `item.fill` when unset */
  itemColor?: string;
  labelColor?: string;
  stroke?: string;
  dash?: boolean;
  icon?: string;
}

export interface PositionedNode {
  id: string;
  kind: string;
  label?: string;
  /** center */
  x: number;
  /** center */
  y: number;
  /** elevation of the layer plane */
  z: number;
  width: number;
  height: number;
  depth: number;
  layer: string;
  parent: string | null;
  /** true when this node stands for a collapsed group */
  isGroup?: boolean;
  longRunning?: boolean;
  /** a queue, stack or tree whose items stand upright on its base box in the 3D perspective view */
  orthogonal?: boolean;
  /** height of the upright items above the base box's top face (0 unless `orthogonal`) */
  rise?: number;
  capacity?: number;
  items?: PositionedItem[];
  meta?: Record<string, any>;
  style: ResolvedNodeStyle;
  ports?: PortModel[];
  /** the model element */
  data: any;
}

export interface PositionedGroup {
  id: string;
  kind: string;
  label?: string;
  x: number;
  y: number;
  z: number;
  width: number;
  height: number;
  depth: number;
  layer: string;
  parent: string | null;
  /** nesting depth (0 = top-level) */
  depthLevel: number;
  style: ResolvedNodeStyle;
  data: any;
}

export interface ResolvedEdgeStyle {
  color: string;
  width: number;
  dash: boolean;
  arrow: boolean;
  particleColor: string;
  particleSize: number;
  speed: number;
  /** how long the operation takes, in ms or a `[min, max]` range */
  latency?: number | [number, number];
  opacity?: number;
}

export interface PositionedEdge {
  id: string;
  kind: string;
  /** visible source element id */
  from: string;
  /** visible target element id */
  to: string;
  /** original model endpoint (may be hidden inside a collapsed group) */
  modelFrom: string;
  modelTo: string;
  label?: string;
  points: { x: number, y: number, z: number }[];
  length: number;
  bidirectional?: boolean;
  crossLayer?: boolean;
  selfLoop?: boolean;
  style: ResolvedEdgeStyle;
  data: any;
}

export interface PositionedLayer {
  id: string;
  label?: string;
  /** elevation (world units) */
  z: number;
  /** index in z order */
  order: number;
  /** how far the layer was raised above its nominal elevation to clear the upright items below it */
  shift?: number;
  /** center of the plane */
  x: number;
  y: number;
  width: number;
  height: number;
  data: any;
}

export interface Bounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

export interface PositionedScene {
  nodes: PositionedNode[];
  groups: PositionedGroup[];
  edges: PositionedEdge[];
  layers: PositionedLayer[];
  bounds: Bounds;
  options: LayoutOptions;
  revision: number;
  nodeById: Map<string, PositionedNode>;
  groupById: Map<string, PositionedGroup>;
  edgeById: Map<string, PositionedEdge>;
}

/**
 * Create an empty scene.
 */
export function emptyScene(options: LayoutOptions): PositionedScene {
  return {
    nodes: [],
    groups: [],
    edges: [],
    layers: [],
    bounds: { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 },
    options,
    revision: 0,
    nodeById: new Map(),
    groupById: new Map(),
    edgeById: new Map(),
  };
}

/**
 * Recompute the index maps and bounds of a scene (after post-processing).
 */
export function indexScene(scene: PositionedScene): PositionedScene {
  scene.nodeById = new Map(scene.nodes.map((n) => [n.id, n]));
  scene.groupById = new Map(scene.groups.map((g) => [g.id, g]));
  scene.edgeById = new Map(scene.edges.map((e) => [e.id, e]));
  const b: Bounds = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  const add = (x: number, y: number, z: number, w = 0, h = 0, d = 0) => {
    b.minX = Math.min(b.minX, x - w / 2);
    b.maxX = Math.max(b.maxX, x + w / 2);
    b.minY = Math.min(b.minY, y - h / 2);
    b.maxY = Math.max(b.maxY, y + h / 2);
    b.minZ = Math.min(b.minZ, z - d / 2);
    b.maxZ = Math.max(b.maxZ, z + d / 2);
  };
  for (const n of scene.nodes) {
    add(n.x, n.y, n.z, n.width, n.height, n.depth);
    // upright items stand above the base box
    if (n.orthogonal && n.rise) add(n.x, n.y, n.z + (n.depth + n.rise) / 2, 0, 0, n.depth + n.rise);
  }
  for (const g of scene.groups) add(g.x, g.y, g.z, g.width, g.height, g.depth);
  for (const l of scene.layers) add(l.x, l.y, l.z, l.width, l.height, 0);
  for (const e of scene.edges) for (const p of e.points) add(p.x, p.y, p.z);
  if (!Number.isFinite(b.minX)) Object.assign(b, { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 });
  scene.bounds = b;
  return scene;
}

/**
 * Center and size of the scene bounds.
 */
export function boundsInfo(b: Bounds) {
  return {
    cx: (b.minX + b.maxX) / 2,
    cy: (b.minY + b.maxY) / 2,
    cz: (b.minZ + b.maxZ) / 2,
    width: b.maxX - b.minX,
    height: b.maxY - b.minY,
    depth: b.maxZ - b.minZ,
  };
}
