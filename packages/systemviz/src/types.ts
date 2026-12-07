// SPDX-License-Identifier: Apache-2.0
/**
 * Public type aliases. This module has no runtime content; it only re-exports
 * types so consumers (and adapter packages) can write
 * `import type { LayoutEngine } from 'systemviz'` etc.
 */

export type {
  LayoutNode,
  LayoutEdge,
  LayoutGraph,
  LayoutOptions,
  LayoutResult,
  LayoutEngine,
  Rect,
  RouteRequest,
  Router,
  PostProcessor,
  MicroLayout,
} from './layout/types.js';
export type {
  PositionedScene,
  PositionedNode,
  PositionedGroup,
  PositionedEdge,
  PositionedLayer,
  PositionedItem,
  UprightPlacement,
  Bounds,
} from './layout/scene.js';
export type { ValidateOptions, ValidationIssue } from './model/schema.js';
export type { Model, NodeModel, EdgeModel, GroupModel, LayerModel, PortModel, LayoutOptionsModel } from './model/normalize.js';
export type { StructuralEvent, ChangeEvent } from './model/graph.js';
export type { KindDefinition, EdgeKindDefinition, EdgeKindOp, SourceFactory, DslKeywordHandler, Plugin } from './registry.js';
export type { Theme } from './theme.js';
export type { Traversal, TrafficEvent, TrafficEvents, TrafficOptions, TrafficState, Particle, NodeStats, EdgeStats } from './traffic/engine.js';
export type { Source, Sink } from './adapters/index.js';
export type { VizOptions, LoadOptions, Hooks, RendererFactory, RendererInstance, RendererContext, VizContainer } from './viz.js';
export type { SvgOptions } from './svg/index.js';
