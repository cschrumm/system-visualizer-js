// SPDX-License-Identifier: Apache-2.0
import { LIGHT_TYPES, MATERIAL_TYPES, SHADOW_TYPES, DEFAULT_LIGHTS, LIGHT_PROPERTIES, MATERIAL_PROPERTIES, TEXTURE_PROPERTIES, UNSUPPORTED_MATERIALS, ENUM_VALUES, FLAG_NAMES, EFFECT_SECTIONS, EFFECT_SETTINGS, canonicalType } from './advanced.js';
import { didYouMean } from './strict.js';
import type { PropertyKind } from './advanced.js';
import { CSS_COLORS, isColorValue } from '../util/color.js';
import { strictIssues } from './strict.js';
import type { StrictRegistry } from './strict.js';
import { isLatency } from '../traffic/timescale.js';

const LATENCY_MESSAGE = 'latency must be a non-negative number or a [min, max] pair';

export { isColorValue };

/**
 * three.js class name of a short type name (`PhongMaterial` -> `MeshPhongMaterial`).
 */
function className(t: string): string {
  return t.endsWith('Material') && t !== 'ShadowMaterial' ? `Mesh${t}` : t;
}

/**
 * JSON Schema of one setting kind (see `PropertyKind` in advanced.js).
 */
function kindSchema(kind: PropertyKind, prop: string): Record<string, any> {
  switch (kind) {
    case 'color':
      return { $ref: '#/$defs/color' };
    case 'number':
      return { type: 'number' };
    case 'boolean':
      return { type: 'boolean' };
    case 'string':
      return { type: 'string', minLength: 1 };
    case 'vec2':
      return { anyOf: [{ type: 'number' }, { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }] };
    case 'sh':
      return { type: 'array', minItems: 9, maxItems: 9, items: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, description: '9 spherical-harmonic coefficients [r, g, b]' };
    default:
      return { enum: [...Object.keys(ENUM_VALUES[prop]), ...Object.values(ENUM_VALUES[prop])], description: 'name or three.js constant' };
  }
}

/**
 * Schema of a light or material entry: the allowed `type` names, and per type
 * (`if type is X then`) exactly the settings that type has.
 */
function entrySchema(types: readonly string[], tables: Record<string, Record<string, PropertyKind>>, typeRequired: boolean): Record<string, any> {
  const settings = (table: Record<string, PropertyKind>) => ({
    properties: Object.fromEntries(Object.entries(table).map(([k, kind]) => [k, k === 'type' ? true : kindSchema(kind, k)])),
    additionalProperties: false,
  });
  const branches: Record<string, any>[] = types.map((t) => ({
    if: { required: ['type'], properties: { type: { enum: [...new Set([t, className(t)])] } } },
    then: settings(tables[t]),
  }));
  // lights without a type change the preconfigured `sun` (directional) or `ambient` light
  if (!typeRequired) branches.push({ if: { not: { required: ['type'] } }, then: settings(tables.DirectionalLight) });
  return {
    type: 'object',
    required: typeRequired ? ['type', 'name'] : ['name'],
    properties: {
      type: { enum: [...new Set(types.flatMap((t) => [t, className(t)]))], description: 'short name or three.js class name' },
      name: { type: 'string', minLength: 1 },
    },
    allOf: branches,
  };
}

/**
 * JSON Schema (draft 2020-12) for the canonical systemviz model.
 * The same object is written to `dist/schema.json` at build time.
 */
export const schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://systemviz.dev/schema/v1.json',
  description: 'Generated from packages/systemviz/src/model/schema.js; a copy is kept at docs/schema/systemviz.schema.json.',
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
          orthogonal: { type: 'boolean', description: 'queues, stacks and trees: stand the items upright on the base box in the 3D perspective view' },
          uprightHeight: { type: 'number', minimum: 0, description: 'orthogonal items: the height they may reach before they shrink (default: layout uprightHeight, else 0.7 × layerGap)' },
          uprightMinScale: { type: 'number', minimum: 0, maximum: 1, description: 'orthogonal items: the smallest scale they shrink to (default 0.4); past it the layers above move up' },
          material: { type: 'string', description: 'name of a material in advanced.materials' },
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
          latency: { $ref: '#/$defs/latency' },
          material: { type: 'string', description: 'name of a material in advanced.materials; draws the edge as a tube' },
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
          x: { type: 'number', description: 'center x in the parent: places the group with the manual engine (pinned with force)' },
          y: { type: 'number', description: 'center y in the parent: places the group with the manual engine (pinned with force)' },
          pinned: { type: 'boolean', description: 'keep x/y fixed with engines that honour pinning (force)' },
          width: { type: 'number', minimum: 0, description: 'size of the box drawn while the group is collapsed or empty' },
          height: { type: 'number', minimum: 0, description: 'size of the box drawn while the group is collapsed or empty' },
        },
        additionalProperties: true,
      },
    },
    styles: {
      type: 'object',
      additionalProperties: { type: 'object', properties: { latency: { $ref: '#/$defs/latency' } } },
    },
    layout: { $ref: '#/$defs/layoutOptions' },
    view: {
      type: 'object',
      properties: {
        picking: { type: 'boolean', description: 'older spelling of advanced.flags.picking, which wins when both are set' },
      },
      additionalProperties: true,
    },
    advanced: {
      type: 'object',
      properties: {
        lights: {
          type: 'array',
          description: 'lights; an entry without type changes a preconfigured light (sun, ambient)',
          items: entrySchema(LIGHT_TYPES, LIGHT_PROPERTIES, false),
        },
        materials: {
          type: 'array',
          description: 'named materials; the first is the default for nodes',
          items: entrySchema(MATERIAL_TYPES, MATERIAL_PROPERTIES, true),
        },
        shadow: {
          type: 'object',
          properties: {
            enabled: { type: 'boolean' },
            type: { enum: [...SHADOW_TYPES] },
            mapSize: { type: 'integer', minimum: 1 },
            bias: { type: 'number' },
            normalBias: { type: 'number' },
            radius: { type: 'number', minimum: 0 },
            opacity: { type: 'number', minimum: 0, maximum: 1 },
            receivers: { enum: ['layers', 'ground', 'none'] },
          },
          additionalProperties: true,
        },
        toneMapping: { type: 'object', description: 'how lit (HDR) colors map to the screen', properties: EFFECT_SETTINGS.toneMapping, additionalProperties: false },
        environment: { type: 'object', description: 'image-based light and reflections for Standard and Physical materials (WebGL)', properties: EFFECT_SETTINGS.environment, additionalProperties: false },
        fog: { type: 'object', description: 'fog in the perspective view; near/far default to the fitted view, density switches to exponential fog', properties: EFFECT_SETTINGS.fog, additionalProperties: false },
        ground: { type: 'object', description: 'a lit plane under the lowest layer that receives shadows, with an optional grid', properties: EFFECT_SETTINGS.ground, additionalProperties: false },
        bloom: { type: 'object', description: 'glow around pixels brighter than threshold (WebGL)', properties: EFFECT_SETTINGS.bloom, additionalProperties: false },
        flags: {
          type: 'object',
          description: 'viewer switches',
          properties: {
            picking: { type: 'boolean', default: true, description: 'click a node to fly the camera to it, Escape to go back' },
          },
          additionalProperties: false,
        },
      },
      additionalProperties: true,
    },
  },
  additionalProperties: true,
  $defs: {
    latency: {
      description: 'how long the operation takes, in milliseconds: one number, or a [min, max] range sampled per particle. A traffic event\'s own duration wins',
      anyOf: [
        { type: 'number', minimum: 0 },
        { type: 'array', items: { type: 'number', minimum: 0 }, minItems: 2, maxItems: 2 },
      ],
    },
    color: {
      description: 'a color three.js understands: #rgb, #rrggbb, rgb(), hsl(), a CSS color name or a 0xRRGGBB number',
      anyOf: [
        { type: 'string', pattern: '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$' },
        { type: 'string', pattern: '^(rgb|hsl)a?\\(.*\\)$' },
        { enum: [...CSS_COLORS] },
        { type: 'integer', minimum: 0, maximum: 16777215 },
      ],
    },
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
        uprightHeight: { type: 'number', minimum: 0, description: 'default for nodes\' uprightHeight' },
        uprightMinScale: { type: 'number', minimum: 0, maximum: 1, description: 'default for nodes\' uprightMinScale' },
      },
      additionalProperties: true,
    },
  },
};

export type ValidationIssue = { path: string; message: string };

export interface ValidateOptions {
  /**
   * also report typos and dangling references the open format allows: unknown
   * properties (with a "did you mean" hint), `undefined` values, unregistered
   * node and edge kinds, and layer references when no layers are declared.
   * Keys starting with `x-` or `_`, and `description`, `data`, `meta`, are always accepted
   */
  strict?: boolean;
  /** kinds to accept in strict mode (default: the built-in kinds) */
  registry?: StrictRegistry;
}

/**
 * Validate a model against the published schema's constraints.
 * This is a hand-written validator covering every constraint expressed in
 * {@link schema} plus referential integrity (edge endpoints, group children,
 * layer references), so no JSON Schema library is needed at runtime.
 */
export function validateModel(model: any, options: ValidateOptions = {}): { valid: boolean; errors: ValidationIssue[] } {
  const errors: ValidationIssue[] = [];
  const err = (path: string, message: string): void => {
    errors.push({ path, message });
  };

  if (!model || typeof model !== 'object' || Array.isArray(model)) {
    err('', 'model must be an object');
    return { valid: false, errors };
  }
  if (model.version != null && model.version !== 1) err('version', 'version must be 1');

  const checkArray = (key: string): any[] => {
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

  const layerIds = new Set<string>();
  layers.forEach((l, i) => {
    const p = `layers[${i}]`;
    if (!l || typeof l !== 'object') return err(p, 'layer must be an object');
    if (typeof l.id !== 'string' || !l.id) err(`${p}.id`, 'layer id is required');
    else if (layerIds.has(l.id)) err(`${p}.id`, `duplicate layer id "${l.id}"`);
    else layerIds.add(l.id);
    if (l.z != null && typeof l.z !== 'number') err(`${p}.z`, 'z must be a number');
  });

  const ids = new Set<string>();
  const nodeIds = new Set<string>();
  const groupIds = new Set<string>();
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
    if (n.orthogonal != null && typeof n.orthogonal !== 'boolean') err(`${p}.orthogonal`, 'orthogonal must be a boolean');
    validateUpright(n, p, err);
    if (n.ports != null) {
      if (!Array.isArray(n.ports)) err(`${p}.ports`, 'ports must be an array');
      else n.ports.forEach((port: any, j: number) => {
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
    for (const k of ['x', 'y']) {
      if (g[k] != null && (typeof g[k] !== 'number' || !Number.isFinite(g[k]))) err(`${p}.${k}`, `${k} must be a number`);
    }
    for (const k of ['width', 'height']) {
      if (g[k] != null && (typeof g[k] !== 'number' || g[k] < 0)) err(`${p}.${k}`, `${k} must be a non-negative number`);
    }
    if (g.pinned != null && typeof g.pinned !== 'boolean') err(`${p}.pinned`, 'pinned must be a boolean');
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
    (Array.isArray(g.children) ? g.children : []).forEach((c: any, j: number) => {
      if (!ids.has(c)) err(`groups[${i}].children[${j}]`, `unknown element "${c}"`);
      if (c === g.id) err(`groups[${i}].children[${j}]`, 'a group cannot contain itself');
    });
  });
  const edgeIds = new Set<string>();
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
    if (e.latency != null && !isLatency(e.latency)) err(`${p}.latency`, LATENCY_MESSAGE);
    if (e.style?.latency != null && !isLatency(e.style.latency)) err(`${p}.style.latency`, LATENCY_MESSAGE);
  });
  if (model.layout != null) validateLayoutOptions(model.layout, 'layout', err);
  if (model.view != null) {
    if (typeof model.view !== 'object' || Array.isArray(model.view)) err('view', 'view must be an object');
    else if (model.view.picking != null && typeof model.view.picking !== 'boolean') err('view.picking', 'picking must be a boolean');
  }
  if (model.styles != null) {
    if (typeof model.styles !== 'object' || Array.isArray(model.styles)) err('styles', 'styles must be an object');
    else {
      for (const [selector, style] of Object.entries<any>(model.styles)) {
        if (style?.latency != null && !isLatency(style.latency)) err(`styles.${selector}.latency`, LATENCY_MESSAGE);
      }
    }
  }
  validateAdvanced(model, err);
  if (options.strict) errors.push(...strictIssues(model, { registry: options.registry }));

  return { valid: errors.length === 0, errors };
}

function validateLayoutOptions(o: any, path: string, err: (path: string, message: string) => void): void {
  if (typeof o !== 'object' || Array.isArray(o)) return err(path, 'layout options must be an object');
  if (o.direction != null && !['DOWN', 'RIGHT', 'UP', 'LEFT'].includes(String(o.direction).toUpperCase())) err(`${path}.direction`, 'direction must be DOWN, RIGHT, UP or LEFT');
  if (o.routing != null && !['orthogonal', 'straight', 'polyline'].includes(o.routing)) err(`${path}.routing`, 'routing must be orthogonal, straight or polyline');
  if (o.strategy != null && !['independent', 'joint'].includes(o.strategy)) err(`${path}.strategy`, 'strategy must be independent or joint');
  for (const k of ['nodeGap', 'rankGap', 'edgeGap', 'padding', 'layerGap']) {
    if (o[k] != null && (typeof o[k] !== 'number' || o[k] < 0)) err(`${path}.${k}`, `${k} must be a non-negative number`);
  }
  if (o.scale != null && (typeof o.scale !== 'number' || o.scale <= 0)) err(`${path}.scale`, 'scale must be a positive number');
  validateUpright(o, path, err);
}

/** `uprightHeight` and `uprightMinScale`, on a node or in layout options. */
function validateUpright(o: any, path: string, err: (path: string, message: string) => void): void {
  if (o.uprightHeight != null && (typeof o.uprightHeight !== 'number' || o.uprightHeight < 0)) err(`${path}.uprightHeight`, 'uprightHeight must be a non-negative number');
  if (o.uprightMinScale != null && (typeof o.uprightMinScale !== 'number' || o.uprightMinScale < 0 || o.uprightMinScale > 1)) err(`${path}.uprightMinScale`, 'uprightMinScale must be a number from 0 to 1');
}

/**
 * Lights, materials and shadow settings, and `material` references from nodes, edges and styles.
 */
function validateAdvanced(model: any, err: (path: string, message: string) => void): void {
  const a = model.advanced;
  const materials = new Set<string>();
  if (a != null) {
    if (typeof a !== 'object' || Array.isArray(a)) return err('advanced', 'advanced must be an object');
    for (const key of ['lights', 'materials'] as const) {
      if (a[key] == null) continue;
      if (!Array.isArray(a[key])) {
        err(`advanced.${key}`, `${key} must be an array`);
        continue;
      }
      const types: readonly string[] = key === 'lights' ? LIGHT_TYPES : MATERIAL_TYPES;
      const tables = key === 'lights' ? LIGHT_PROPERTIES : MATERIAL_PROPERTIES;
      const seen = new Set<string>();
      a[key].forEach((e: any, i: number) => {
        const p = `advanced.${key}[${i}]`;
        if (!e || typeof e !== 'object') return err(p, 'entry must be an object');
        if (typeof e.name !== 'string' || !e.name) err(`${p}.name`, 'name is required');
        else if (seen.has(e.name)) err(`${p}.name`, `duplicate name "${e.name}"`);
        else seen.add(e.name);
        if (key === 'materials' && e.enabled !== false && typeof e.name === 'string') materials.add(e.name);
        // a light without a type changes one of the default lights (sun, ambient)
        let type: string | undefined = e.type == null && key === 'lights' ? DEFAULT_LIGHTS.find((l) => l.name === e.name)?.type : undefined;
        if (e.type == null && !type) return err(`${p}.type`, `type is required (${types.join(', ')})`);
        if (e.type != null) {
          type = typeof e.type === 'string' ? canonicalType(e.type) : undefined;
          if (!type || !types.includes(type)) {
            const reason = (UNSUPPORTED_MATERIALS as Record<string, string>)[e.type];
            return err(`${p}.type`, reason ? `"${e.type}" is not supported: ${reason}` : `unknown type "${e.type}" (${types.join(', ')})`);
          }
        }
        validateProperties(e, tables[type as string], p, type as string, err);
      });
    }
    const s = a.shadow;
    if (s != null) {
      if (typeof s !== 'object' || Array.isArray(s)) err('advanced.shadow', 'shadow must be an object');
      else {
        if (s.enabled != null && typeof s.enabled !== 'boolean') err('advanced.shadow.enabled', 'enabled must be a boolean');
        if (s.type != null && !(SHADOW_TYPES as readonly string[]).includes(s.type)) err('advanced.shadow.type', `type must be ${SHADOW_TYPES.join(', ')}`);
        if (s.mapSize != null && (typeof s.mapSize !== 'number' || s.mapSize < 1)) err('advanced.shadow.mapSize', 'mapSize must be a positive number');
        if (s.receivers != null && !['layers', 'ground', 'none'].includes(s.receivers)) err('advanced.shadow.receivers', 'receivers must be layers, ground or none');
      }
    }
    for (const section of EFFECT_SECTIONS) {
      const value = a[section];
      if (value == null) continue;
      const p = `advanced.${section}`;
      if (typeof value !== 'object' || Array.isArray(value)) {
        err(p, `${section} must be an object`);
        continue;
      }
      const settings = EFFECT_SETTINGS[section];
      for (const [k, v] of Object.entries(value)) {
        if (!settings[k]) err(`${p}.${k}`, `${section} has no setting "${k}"${didYouMean(k, Object.keys(settings))}`);
        else checkSetting(v, settings[k], `${p}.${k}`, k, err);
      }
      if (section === 'fog' && typeof value.near === 'number' && typeof value.far === 'number' && value.far <= value.near) err(`${p}.far`, 'far must be greater than near');
    }
    const f = a.flags;
    if (f != null) {
      if (typeof f !== 'object' || Array.isArray(f)) err('advanced.flags', 'flags must be an object');
      else {
        for (const [k, v] of Object.entries(f)) {
          if (!(FLAG_NAMES as string[]).includes(k)) err(`advanced.flags.${k}`, `unknown flag "${k}" (expected ${FLAG_NAMES.join(', ')})`);
          else if (typeof v !== 'boolean') err(`advanced.flags.${k}`, `${k} must be a boolean`);
        }
      }
    }
  }
  const ref = (m: any, p: string): void => {
    if (m == null) return;
    if (typeof m !== 'string') err(p, 'material must be a string');
    else if (!materials.has(m)) err(p, `unknown material "${m}"`);
  };
  (Array.isArray(model.nodes) ? model.nodes : []).forEach((n: any, i: number) => ref(n?.material ?? n?.style?.material, `nodes[${i}].material`));
  (Array.isArray(model.edges) ? model.edges : []).forEach((e: any, i: number) => ref(e?.material ?? e?.style?.material, `edges[${i}].material`));
  if (model.styles && typeof model.styles === 'object') for (const [sel, st] of Object.entries(model.styles)) ref((st as any)?.material, `styles.${sel}.material`);
}

/**
 * Check one effect setting against its JSON Schema fragment (see `EFFECT_SETTINGS`).
 */
function checkSetting(v: any, spec: Record<string, any>, path: string, key: string, err: (path: string, message: string) => void): void {
  if (spec.$ref === '#/$defs/color') {
    if (!isColorValue(v)) err(path, `${key} must be a color (#rrggbb, rgb(), hsl(), a CSS color name or a number)`);
  } else if (spec.enum) {
    if (!spec.enum.includes(v)) err(path, `${key} must be one of ${spec.enum.join(', ')}`);
  } else if (spec.type === 'boolean') {
    if (typeof v !== 'boolean') err(path, `${key} must be a boolean`);
  } else if (spec.type === 'number') {
    if (typeof v !== 'number' || !Number.isFinite(v)) err(path, `${key} must be a number`);
    else if (spec.minimum != null && v < spec.minimum) err(path, `${key} must be at least ${spec.minimum}`);
    else if (spec.exclusiveMinimum != null && v <= spec.exclusiveMinimum) err(path, `${key} must be greater than ${spec.exclusiveMinimum}`);
    else if (spec.maximum != null && v > spec.maximum) err(path, `${key} must be at most ${spec.maximum}`);
  }
}

/**
 * Check every setting of a light or material against the property table of its type.
 */
function validateProperties(
  entry: Record<string, any>,
  table: Record<string, PropertyKind>,
  path: string,
  type: string,
  err: (path: string, message: string) => void,
): void {
  for (const [k, v] of Object.entries(entry)) {
    const p = `${path}.${k}`;
    const kind = table[k];
    if (!kind) {
      if ((TEXTURE_PROPERTIES as readonly string[]).includes(k)) err(p, `texture property "${k}" is not supported; only colors, numbers, booleans and enums can be set`);
      else err(p, `${type} has no property "${k}"`);
      continue;
    }
    if (kind === 'string' && k !== 'type' && typeof v !== 'string') err(p, `${k} must be a string`);
    else if (kind === 'number' && (typeof v !== 'number' || !Number.isFinite(v))) err(p, `${k} must be a number`);
    else if (kind === 'boolean' && typeof v !== 'boolean') err(p, `${k} must be a boolean`);
    else if (kind === 'color' && !isColorValue(v)) err(p, `${k} must be a color (#rrggbb, rgb(), hsl(), a CSS color name or a number)`);
    else if (kind === 'vec2' && !(typeof v === 'number' || (Array.isArray(v) && v.length === 2 && v.every((x: unknown) => typeof x === 'number')))) err(p, `${k} must be a number or [x, y]`);
    else if (kind === 'sh' && !(Array.isArray(v) && v.length === 9 && v.every((c: unknown) => Array.isArray(c) && c.length === 3 && c.every((x: unknown) => typeof x === 'number')))) err(p, `${k} must be 9 [r, g, b] coefficients`);
    else if (kind === 'enum') {
      const values = ENUM_VALUES[k];
      const ok = typeof v === 'number' ? Object.values(values).includes(v) : typeof v === 'string' && v in values;
      if (!ok) err(p, `${k} must be one of ${Object.keys(values).join(', ')} (or the matching three.js constant)`);
    }
  }
}

export class ModelError extends Error {
  issues: ValidationIssue[];

  constructor(message: string, issues: ValidationIssue[]) {
    super(message);
    this.name = 'ModelError';
    this.issues = issues;
  }
}
