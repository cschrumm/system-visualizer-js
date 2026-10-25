// SPDX-License-Identifier: Apache-2.0

/**
 * The positioned scene is the renderer-independent output of the layout
 * pipeline. Every renderer (three.js, SVG, custom) consumes exactly this.
 */

/**
 * @typedef {object} PositionedItem
 * @property {string} id
 * @property {string} [label]
 * @property {number} x  relative to the node center
 * @property {number} y  relative to the node center
 * @property {number} width
 * @property {number} height
 * @property {number} [depth]
 * @property {number} [index]
 * @property {string} [parent]  for tree items
 * @property {boolean} [collapsed]
 * @property {boolean} [ghost]  empty slot (queue capacity) rather than an item
 * @property {string} [color]
 * @property {any} [data]
 */

/**
 * @typedef {object} ResolvedNodeStyle
 * @property {string} color
 * @property {string} shape
 * @property {number} [opacity]
 * @property {string} [labelColor]
 * @property {string} [stroke]
 * @property {boolean} [dash]
 * @property {string} [icon]
 */

/**
 * @typedef {object} PositionedNode
 * @property {string} id
 * @property {string} kind
 * @property {string} [label]
 * @property {number} x  center
 * @property {number} y  center
 * @property {number} z  elevation of the layer plane
 * @property {number} width
 * @property {number} height
 * @property {number} depth
 * @property {string} layer
 * @property {string | null} parent
 * @property {boolean} [isGroup]  true when this node stands for a collapsed group
 * @property {boolean} [longRunning]
 * @property {boolean} [orthogonal]  a queue or stack that stands upright on its layer plane in the 3D perspective view
 * @property {number} [capacity]
 * @property {PositionedItem[]} [items]
 * @property {Record<string, any>} [meta]
 * @property {ResolvedNodeStyle} style
 * @property {import('../model/normalize.js').PortModel[]} [ports]
 * @property {any} data  the model element
 */

/**
 * @typedef {object} PositionedGroup
 * @property {string} id
 * @property {string} kind
 * @property {string} [label]
 * @property {number} x
 * @property {number} y
 * @property {number} z
 * @property {number} width
 * @property {number} height
 * @property {number} depth
 * @property {string} layer
 * @property {string | null} parent
 * @property {number} depthLevel  nesting depth (0 = top-level)
 * @property {ResolvedNodeStyle} style
 * @property {any} data
 */

/**
 * @typedef {object} ResolvedEdgeStyle
 * @property {string} color
 * @property {number} width
 * @property {boolean} dash
 * @property {boolean} arrow
 * @property {string} particleColor
 * @property {number} particleSize
 * @property {number} speed
 * @property {number} [opacity]
 */

/**
 * @typedef {object} PositionedEdge
 * @property {string} id
 * @property {string} kind
 * @property {string} from  visible source element id
 * @property {string} to    visible target element id
 * @property {string} modelFrom  original model endpoint (may be hidden inside a collapsed group)
 * @property {string} modelTo
 * @property {string} [label]
 * @property {{ x: number, y: number, z: number }[]} points
 * @property {number} length
 * @property {boolean} [bidirectional]
 * @property {boolean} [crossLayer]
 * @property {boolean} [selfLoop]
 * @property {ResolvedEdgeStyle} style
 * @property {any} data
 */

/**
 * @typedef {object} PositionedLayer
 * @property {string} id
 * @property {string} [label]
 * @property {number} z   elevation (world units)
 * @property {number} order  index in z order
 * @property {number} x  center of the plane
 * @property {number} y
 * @property {number} width
 * @property {number} height
 * @property {any} data
 */

/**
 * @typedef {object} Bounds
 * @property {number} minX
 * @property {number} minY
 * @property {number} minZ
 * @property {number} maxX
 * @property {number} maxY
 * @property {number} maxZ
 */

/**
 * @typedef {object} PositionedScene
 * @property {PositionedNode[]} nodes
 * @property {PositionedGroup[]} groups
 * @property {PositionedEdge[]} edges
 * @property {PositionedLayer[]} layers
 * @property {Bounds} bounds
 * @property {import('./types.js').LayoutOptions} options
 * @property {number} revision
 * @property {Map<string, PositionedNode>} nodeById
 * @property {Map<string, PositionedGroup>} groupById
 * @property {Map<string, PositionedEdge>} edgeById
 */

/**
 * Create an empty scene.
 * @param {import('./types.js').LayoutOptions} options
 * @returns {PositionedScene}
 */
export function emptyScene(options) {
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
 * @param {PositionedScene} scene
 */
export function indexScene(scene) {
  scene.nodeById = new Map(scene.nodes.map((n) => [n.id, n]));
  scene.groupById = new Map(scene.groups.map((g) => [g.id, g]));
  scene.edgeById = new Map(scene.edges.map((e) => [e.id, e]));
  const b = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
  const add = (x, y, z, w = 0, h = 0, d = 0) => {
    b.minX = Math.min(b.minX, x - w / 2);
    b.maxX = Math.max(b.maxX, x + w / 2);
    b.minY = Math.min(b.minY, y - h / 2);
    b.maxY = Math.max(b.maxY, y + h / 2);
    b.minZ = Math.min(b.minZ, z - d / 2);
    b.maxZ = Math.max(b.maxZ, z + d / 2);
  };
  for (const n of scene.nodes) add(n.x, n.y, n.z, n.width, n.height, n.depth);
  for (const g of scene.groups) add(g.x, g.y, g.z, g.width, g.height, g.depth);
  for (const l of scene.layers) add(l.x, l.y, l.z, l.width, l.height, 0);
  for (const e of scene.edges) for (const p of e.points) add(p.x, p.y, p.z);
  if (!Number.isFinite(b.minX)) Object.assign(b, { minX: 0, minY: 0, minZ: 0, maxX: 0, maxY: 0, maxZ: 0 });
  scene.bounds = b;
  return scene;
}

/**
 * Center and size of the scene bounds.
 * @param {Bounds} b
 */
export function boundsInfo(b) {
  return {
    cx: (b.minX + b.maxX) / 2,
    cy: (b.minY + b.maxY) / 2,
    cz: (b.minZ + b.maxZ) / 2,
    width: b.maxX - b.minX,
    height: b.maxY - b.minY,
    depth: b.maxZ - b.minZ,
  };
}
