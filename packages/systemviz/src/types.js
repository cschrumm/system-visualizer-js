// SPDX-License-Identifier: Apache-2.0
/**
 * Public type aliases. This module has no runtime content; it only re-exports
 * JSDoc typedefs so consumers (and adapter packages) can write
 * `import('systemviz').LayoutEngine` etc.
 */

/** @typedef {import('./layout/types.js').LayoutNode} LayoutNode */
/** @typedef {import('./layout/types.js').LayoutEdge} LayoutEdge */
/** @typedef {import('./layout/types.js').LayoutGraph} LayoutGraph */
/** @typedef {import('./layout/types.js').LayoutOptions} LayoutOptions */
/** @typedef {import('./layout/types.js').LayoutResult} LayoutResult */
/** @typedef {import('./layout/types.js').LayoutEngine} LayoutEngine */
/** @typedef {import('./layout/types.js').Rect} Rect */
/** @typedef {import('./layout/types.js').RouteRequest} RouteRequest */
/** @typedef {import('./layout/types.js').Router} Router */
/** @typedef {import('./layout/types.js').PostProcessor} PostProcessor */
/** @typedef {import('./layout/types.js').MicroLayout} MicroLayout */
/** @typedef {import('./layout/scene.js').PositionedScene} PositionedScene */
/** @typedef {import('./layout/scene.js').PositionedNode} PositionedNode */
/** @typedef {import('./layout/scene.js').PositionedGroup} PositionedGroup */
/** @typedef {import('./layout/scene.js').PositionedEdge} PositionedEdge */
/** @typedef {import('./layout/scene.js').PositionedLayer} PositionedLayer */
/** @typedef {import('./layout/scene.js').PositionedItem} PositionedItem */
/** @typedef {import('./layout/scene.js').Bounds} Bounds */
/** @typedef {import('./model/normalize.js').Model} Model */
/** @typedef {import('./model/normalize.js').NodeModel} NodeModel */
/** @typedef {import('./model/normalize.js').EdgeModel} EdgeModel */
/** @typedef {import('./model/normalize.js').GroupModel} GroupModel */
/** @typedef {import('./model/normalize.js').LayerModel} LayerModel */
/** @typedef {import('./model/normalize.js').PortModel} PortModel */
/** @typedef {import('./model/normalize.js').LayoutOptionsModel} LayoutOptionsModel */
/** @typedef {import('./model/graph.js').StructuralEvent} StructuralEvent */
/** @typedef {import('./model/graph.js').ChangeEvent} ChangeEvent */
/** @typedef {import('./registry.js').KindDefinition} KindDefinition */
/** @typedef {import('./registry.js').EdgeKindDefinition} EdgeKindDefinition */
/** @typedef {import('./registry.js').SourceFactory} SourceFactory */
/** @typedef {import('./registry.js').DslKeywordHandler} DslKeywordHandler */
/** @typedef {import('./registry.js').Plugin} Plugin */
/** @typedef {import('./theme.js').Theme} Theme */
/** @typedef {import('./traffic/engine.js').Traversal} Traversal */
/** @typedef {import('./traffic/engine.js').TrafficEvent} TrafficEvent */
/** @typedef {import('./traffic/engine.js').TrafficEvents} TrafficEvents */
/** @typedef {import('./traffic/engine.js').TrafficOptions} TrafficOptions */
/** @typedef {import('./traffic/engine.js').TrafficState} TrafficState */
/** @typedef {import('./traffic/engine.js').Particle} Particle */
/** @typedef {import('./traffic/engine.js').NodeStats} NodeStats */
/** @typedef {import('./traffic/engine.js').EdgeStats} EdgeStats */
/** @typedef {import('./adapters/index.js').Source} Source */
/** @typedef {import('./adapters/index.js').Sink} Sink */
/** @typedef {import('./viz.js').VizOptions} VizOptions */
/** @typedef {import('./viz.js').Hooks} Hooks */
/** @typedef {import('./viz.js').RendererFactory} RendererFactory */
/** @typedef {import('./viz.js').RendererInstance} RendererInstance */
/** @typedef {import('./viz.js').RendererContext} RendererContext */
/** @typedef {import('./svg/index.js').SvgOptions} SvgOptions */

export {};
