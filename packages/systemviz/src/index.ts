// SPDX-License-Identifier: Apache-2.0
/**
 * systemviz core: model, layouts, primitives, traffic engine, SVG renderer and adapters.
 * Renderer and language entry points live in sub-paths:
 *   - `systemviz/three`    three.js renderer (requires the `three` peer dependency)
 *   - `systemviz/svg`      SVG renderer (also exported here)
 *   - `systemviz/dsl`      text DSL parser
 *   - `systemviz/element`  `<system-viz>` custom element
 *   - `systemviz/adapters` input adapters (also exported here)
 */
export const version = '0.1.0';

export * from './types.js';

export { createSystemViz, SystemViz } from './viz.js';
export { SystemGraph, itemChangeIds } from './model/graph.js';
export { normalizeModel } from './model/normalize.js';
export { schema, validateModel, isColorValue, ModelError } from './model/schema.js';
export { strictIssues, BUILTIN_NODE_KINDS, BUILTIN_EDGE_KINDS, BUILTIN_KIND_PROPERTIES } from './model/strict.js';
export {
  resolveAdvanced,
  canonicalType,
  ADVANCED_DEFAULTS,
  DEFAULT_LIGHTS,
  LIGHT_DEFAULTS,
  MATERIAL_DEFAULTS,
  SHADOW_DEFAULTS,
  TONE_MAPPING_DEFAULTS,
  ENVIRONMENT_DEFAULTS,
  FOG_DEFAULTS,
  GROUND_DEFAULTS,
  BLOOM_DEFAULTS,
  LIGHT_TYPES,
  MATERIAL_TYPES,
  SHADOW_TYPES,
  TONE_MAPPING_TYPES,
  TONE_MAPPING_VALUES,
  ENVIRONMENT_PRESETS,
  EFFECT_SECTIONS,
  EFFECT_SETTINGS,
  LIGHT_PROPERTIES,
  MATERIAL_PROPERTIES,
  TEXTURE_PROPERTIES,
  UNSUPPORTED_MATERIALS,
  ENUM_VALUES,
  PROPERTY_MIN_REVISION,
} from './model/advanced.js';
export { Registry, createRegistry, builtinKinds, builtinEdgeKinds } from './registry.js';
export { lightTheme, darkTheme, resolveTheme } from './theme.js';
export {
  runLayout,
  resolveLayoutOptions,
  computeNodeSize,
  scaleScene,
  installBuiltinLayouts,
  builtinEngines,
  builtinRouters,
  DEFAULT_LAYOUT_OPTIONS,
  layeredEngine,
  treeEngine,
  gridEngine,
  manualEngine,
  forceEngine,
  layeredLayout,
  treeLayout,
  gridLayout,
  manualLayout,
  forceLayout,
  orthogonalRouter,
  straightRouter,
  polylineRouter,
  routeOrthogonal,
  routeGeneric,
  emptyScene,
  indexScene,
  boundsInfo,
  resolveNodeStyle,
  resolveEdgeStyle,
  stackMicroLayout,
  queueMicroLayout,
  topicMicroLayout,
  treeMicroLayout,
  normalizeItems,
} from './layout/index.js';
export { builtinPrimitives, installBuiltinPrimitives, applyPrimitiveOp, stackPrimitive, queuePrimitive, topicPrimitive, treePrimitive, boxPrimitive } from './primitives/index.js';
export { TrafficEngine, defaultColorizeNode } from './traffic/engine.js';
export { createTimeScale } from './traffic/timescale.js';
export type { Latency, TimeScale, TimeScaleOption } from './traffic/timescale.js';
export { svgRenderer, renderToString, describeScene, shapePath, makeProjection, computeViewBox, SvgRendererInstance } from './svg/index.js';
export {
  createSource,
  sseSource,
  websocketSource,
  pollSource,
  iterableSource,
  functionSource,
  timerSource,
  parseMessage,
  builtinSources,
  installBuiltinSources,
} from './adapters/index.js';
export { Emitter } from './util/emitter.js';
export { Polyline, simplifyPolyline, easings, lerp, clamp, createRandom } from './util/math.js';
export { parseColor, toHex, toInt, mix, shade, luminance } from './util/color.js';
export { uid, camelCase } from './util/ids.js';
