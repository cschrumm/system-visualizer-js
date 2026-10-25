// SPDX-License-Identifier: Apache-2.0

/**
 * systemviz DSL: a small, line-oriented language that compiles to the JSON model.
 *
 * ```
 * layer edge z=0
 * layer services z=1
 * service api "Orders API" @services
 * queue orders capacity=500 @services
 * service worker long-running @services
 * database db @data
 * group checkout "Checkout" layout=layered dir=right routing=orthogonal padding=16 {
 *   api -> orders : publish
 *   orders -> worker : consume
 * }
 * worker -> db : call "writes"
 * style publish color=#f59e0b dashed
 * layout engine=layered dir=down nodeGap=40
 * view picking
 * advanced {
 *   lights { sun intensity=2; PointLight lamp at=api z=120 }
 *   materials { PhongMaterial matte shininess=10; PhysicalMaterial glass transmission=0.8 }
 *   shadow map-size=2048
 * }
 * ```
 *
 * Statements: `layer`, `group` / `box` (nestable blocks), `style`, `layout`, `view`, `advanced`,
 * node declarations (`<kind> <id> ["label"] [attrs] [@layer]`), edge chains
 * (`a -> b -> c : kind ["label"] [attrs]`, also `<-` and `<->`) and any
 * keyword registered through `registry.registerDslKeyword()`.
 */

export { DslError, tokenize } from './tokenize.js';
export { parse, compile } from './parser.js';
export { validate } from './validate.js';
export { stringify, treePaths } from './stringify.js';
