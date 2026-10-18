// SPDX-License-Identifier: Apache-2.0

/**
 * JSON Schema (draft 2020-12) for the canonical systemviz model.
 * The same object is written to `dist/schema.json` at build time.
 */
export const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://systemviz.dev/schema/v1.json',
  title: 'systemviz model',
  type: 'object',
  properties: {
    version: { type: 'integer', const: 1 },
    layers: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', minLength: 1 },
          z: { type: 'number' },
          label: { type: 'string' },
        },
        additionalProperties: true,
      },
    },
    nodes: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', minLength: 1 },
          kind: { type: 'string' },
          label: { type: 'string' },
          layer: { type: 'string' },
          parent: { type: ['string', 'null'] },
          width: { type: 'number', minimum: 0 },
          height: { type: 'number', minimum: 0 },
          depth: { type: 'number', minimum: 0 },
          x: { type: 'number' },
          y: { type: 'number' },
          pinned: { type: 'boolean' },
          capacity: { type: 'integer', minimum: 0 },
          items: { type: 'array' },
          longRunning: { type: 'boolean' },
          ports: {
            type: 'array',
            items: {
              oneOf: [
                { type: 'string', pattern: '^[^/]+(/(top|bottom|left|right)(/(0(\\.\\d+)?|1(\\.0+)?))?)?$', description: 'shorthand "id", "id/side" or "id/side/position"' },
                {
                  type: 'object',
                  required: ['id'],
                  properties: {
                    id: { type: 'string' },
                    side: { enum: ['top', 'bottom', 'left', 'right'] },
                    position: { type: 'number', minimum: 0, maximum: 1 },
                  },
                },
              ],
            },
          },
          style: { type: 'object' },
        },
        additionalProperties: true,
      },
    },
    edges: {
      type: 'array',
      items: {
        type: 'object',
        required: ['from', 'to'],
        properties: {
          id: { type: 'string', minLength: 1 },
          from: { type: 'string', minLength: 1 },
          to: { type: 'string', minLength: 1 },
          kind: { type: 'string' },
          label: { type: 'string' },
          fromPort: { type: 'string' },
          toPort: { type: 'string' },
          bidirectional: { type: 'boolean' },
          weight: { type: 'number' },
          style: { type: 'object' },
        },
        additionalProperties: true,
      },
    },
    groups: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string', minLength: 1 },
          kind: { type: 'string' },
          label: { type: 'string' },
          layer: { type: 'string' },
          parent: { type: ['string', 'null'] },
          children: { type: 'array', items: { type: 'string' } },
          collapsed: { type: 'boolean' },
          layout: { $ref: '#/$defs/layoutOptions' },
          style: { type: 'object' },
        },
        additionalProperties: true,
      },
    },
    styles: {
      type: 'object',
      additionalProperties: { type: 'object' },
    },
    layout: { $ref: '#/$defs/layoutOptions' },
  },
  additionalProperties: true,
  $defs: {
    layoutOptions: {
      type: 'object',
      properties: {
        engine: { type: 'string' },
        direction: { enum: ['DOWN', 'RIGHT', 'UP', 'LEFT', 'down', 'right', 'up', 'left'] },
        routing: { enum: ['orthogonal', 'straight', 'polyline'] },
        strategy: { enum: ['independent', 'joint'] },
        nodeGap: { type: 'number', minimum: 0 },
        rankGap: { type: 'number', minimum: 0 },
        edgeGap: { type: 'number', minimum: 0 },
        padding: { type: 'number', minimum: 0 },
        layerGap: { type: 'number', minimum: 0 },
        scale: { type: 'number', exclusiveMinimum: 0 },
      },
      additionalProperties: true,
    },
  },
};

/**
 * @typedef {{ path: string, message: string }} ValidationIssue
 */

/**
 * Validate a model against the published schema's constraints.
 * This is a hand-written validator covering every constraint expressed in
 * {@link schema} plus referential integrity (edge endpoints, group children,
 * layer references), so no JSON Schema library is needed at runtime.
 *
 * @param {any} model
 * @returns {{ valid: boolean, errors: ValidationIssue[] }}
 */
export function validateModel(model) {
  /** @type {ValidationIssue[]} */
  const errors = [];
  const err = (path, message) => errors.push({ path, message });

  if (!model || typeof model !== 'object' || Array.isArray(model)) {
    err('', 'model must be an object');
    return { valid: false, errors };
  }
  if (model.version != null && model.version !== 1) err('version', 'version must be 1');

  const checkArray = (key) => {
    if (model[key] == null) return [];
    if (!Array.isArray(model[key])) {
      err(key, `${key} must be an array`);
      return [];
    }
    return model[key];
  };

  const layers = checkArray('layers');
  const nodes = checkArray('nodes');
  const edges = checkArray('edges');
  const groups = checkArray('groups');

  const layerIds = new Set();
  layers.forEach((l, i) => {
    const p = `layers[${i}]`;
    if (!l || typeof l !== 'object') return err(p, 'layer must be an object');
    if (typeof l.id !== 'string' || !l.id) err(`${p}.id`, 'layer id is required');
    else if (layerIds.has(l.id)) err(`${p}.id`, `duplicate layer id "${l.id}"`);
    else layerIds.add(l.id);
    if (l.z != null && typeof l.z !== 'number') err(`${p}.z`, 'z must be a number');
  });

  const ids = new Set();
  const nodeIds = new Set();
  const groupIds = new Set();
  nodes.forEach((n, i) => {
    const p = `nodes[${i}]`;
    if (!n || typeof n !== 'object') return err(p, 'node must be an object');
    if (typeof n.id !== 'string' || !n.id) return err(`${p}.id`, 'node id is required');
    if (ids.has(n.id)) err(`${p}.id`, `duplicate element id "${n.id}"`);
    ids.add(n.id);
    nodeIds.add(n.id);
    for (const k of ['width', 'height', 'depth']) {
      if (n[k] != null && (typeof n[k] !== 'number' || n[k] < 0)) err(`${p}.${k}`, `${k} must be a non-negative number`);
    }
    if (n.capacity != null && (!Number.isInteger(n.capacity) || n.capacity < 0)) err(`${p}.capacity`, 'capacity must be a non-negative integer');
    if (n.items != null && !Array.isArray(n.items)) err(`${p}.items`, 'items must be an array');
    if (n.ports != null) {
      if (!Array.isArray(n.ports)) err(`${p}.ports`, 'ports must be an array');
      else n.ports.forEach((port, j) => {
        if (typeof port === 'string') {
          if (!/^[^/]+(\/(top|bottom|left|right)(\/(0(\.\d+)?|1(\.0+)?))?)?$/.test(port)) err(`${p}.ports[${j}]`, 'port shorthand must be "id", "id/side" or "id/side/position"');
          return;
        }
        if (!port || typeof port.id !== 'string') err(`${p}.ports[${j}].id`, 'port id is required');
        if (port?.side != null && !['top', 'bottom', 'left', 'right'].includes(port.side)) err(`${p}.ports[${j}].side`, 'invalid side');
        if (port?.position != null && (typeof port.position !== 'number' || port.position < 0 || port.position > 1)) err(`${p}.ports[${j}].position`, 'position must be in 0..1');
      });
    }
  });
  groups.forEach((g, i) => {
    const p = `groups[${i}]`;
    if (!g || typeof g !== 'object') return err(p, 'group must be an object');
    if (typeof g.id !== 'string' || !g.id) return err(`${p}.id`, 'group id is required');
    if (ids.has(g.id)) err(`${p}.id`, `duplicate element id "${g.id}"`);
    ids.add(g.id);
    groupIds.add(g.id);
    if (g.children != null && !Array.isArray(g.children)) err(`${p}.children`, 'children must be an array of ids');
    if (g.layout != null) validateLayoutOptions(g.layout, `${p}.layout`, err);
  });

  // references
  const hasLayerDecl = layerIds.size > 0;
  nodes.forEach((n, i) => {
    if (!n || typeof n !== 'object') return;
    if (n.layer != null && hasLayerDecl && !layerIds.has(n.layer)) err(`nodes[${i}].layer`, `unknown layer "${n.layer}"`);
    if (n.parent != null && !groupIds.has(n.parent)) err(`nodes[${i}].parent`, `unknown group "${n.parent}"`);
  });
  groups.forEach((g, i) => {
    if (!g || typeof g !== 'object') return;
    if (g.layer != null && hasLayerDecl && !layerIds.has(g.layer)) err(`groups[${i}].layer`, `unknown layer "${g.layer}"`);
    if (g.parent != null && !groupIds.has(g.parent)) err(`groups[${i}].parent`, `unknown group "${g.parent}"`);
    if (g.parent === g.id) err(`groups[${i}].parent`, 'a group cannot be its own parent');
    (Array.isArray(g.children) ? g.children : []).forEach((c, j) => {
      if (!ids.has(c)) err(`groups[${i}].children[${j}]`, `unknown element "${c}"`);
      if (c === g.id) err(`groups[${i}].children[${j}]`, 'a group cannot contain itself');
    });
  });
  const edgeIds = new Set();
  edges.forEach((e, i) => {
    const p = `edges[${i}]`;
    if (!e || typeof e !== 'object') return err(p, 'edge must be an object');
    if (typeof e.from !== 'string' || !e.from) err(`${p}.from`, 'from is required');
    else if (!ids.has(e.from)) err(`${p}.from`, `unknown element "${e.from}"`);
    if (typeof e.to !== 'string' || !e.to) err(`${p}.to`, 'to is required');
    else if (!ids.has(e.to)) err(`${p}.to`, `unknown element "${e.to}"`);
    if (e.id != null) {
      if (typeof e.id !== 'string' || !e.id) err(`${p}.id`, 'edge id must be a non-empty string');
      else if (edgeIds.has(e.id) || ids.has(e.id)) err(`${p}.id`, `duplicate id "${e.id}"`);
      else edgeIds.add(e.id);
    }
  });
  if (model.layout != null) validateLayoutOptions(model.layout, 'layout', err);
  if (model.styles != null && (typeof model.styles !== 'object' || Array.isArray(model.styles))) err('styles', 'styles must be an object');

  return { valid: errors.length === 0, errors };
}

/**
 * @param {any} o
 * @param {string} path
 * @param {(path: string, message: string) => void} err
 */
function validateLayoutOptions(o, path, err) {
  if (typeof o !== 'object' || Array.isArray(o)) return err(path, 'layout options must be an object');
  if (o.direction != null && !['DOWN', 'RIGHT', 'UP', 'LEFT'].includes(String(o.direction).toUpperCase())) err(`${path}.direction`, 'direction must be DOWN, RIGHT, UP or LEFT');
  if (o.routing != null && !['orthogonal', 'straight', 'polyline'].includes(o.routing)) err(`${path}.routing`, 'routing must be orthogonal, straight or polyline');
  if (o.strategy != null && !['independent', 'joint'].includes(o.strategy)) err(`${path}.strategy`, 'strategy must be independent or joint');
  for (const k of ['nodeGap', 'rankGap', 'edgeGap', 'padding', 'layerGap']) {
    if (o[k] != null && (typeof o[k] !== 'number' || o[k] < 0)) err(`${path}.${k}`, `${k} must be a non-negative number`);
  }
  if (o.scale != null && (typeof o.scale !== 'number' || o.scale <= 0)) err(`${path}.scale`, 'scale must be a positive number');
}

export class ModelError extends Error {
  /**
   * @param {string} message
   * @param {ValidationIssue[]} issues
   */
  constructor(message, issues) {
    super(message);
    this.name = 'ModelError';
    this.issues = issues;
  }
}
