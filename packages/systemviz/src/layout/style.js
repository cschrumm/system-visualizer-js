// SPDX-License-Identifier: Apache-2.0

/**
 * Style resolution: kind defaults < theme < model styles (by kind, then by id) < element style.
 *
 * Model style selectors (keys of `model.styles`):
 * - `service` or `node.service` for node kinds, `edge.publish` or `publish` for edge kinds
 * - `#id` for a single element, `group` / `group.box` for groups, `layer.services` for layers
 */

/**
 * @param {Record<string, Record<string, any>>} styles
 * @param {string[]} selectors
 */
function collect(styles, selectors) {
  /** @type {Record<string, any>} */
  const out = {};
  for (const s of selectors) if (styles[s]) Object.assign(out, styles[s]);
  return out;
}

/**
 * @param {import('../model/normalize.js').NodeModel | import('../model/normalize.js').GroupModel} el
 * @param {import('../registry.js').KindDefinition} kind
 * @param {import('../theme.js').Theme} theme
 * @param {Record<string, Record<string, any>>} styles
 * @param {boolean} [isGroup]
 * @returns {import('./scene.js').ResolvedNodeStyle}
 */
export function resolveNodeStyle(el, kind, theme, styles, isGroup = false) {
  const fromModel = collect(styles, isGroup ? ['group', `group.${el.kind}`, `#${el.id}`] : [el.kind, `node.${el.kind}`, `#${el.id}`]);
  const own = el.style ?? {};
  const color = own.color ?? fromModel.color ?? theme.kinds[el.kind] ?? kind.color ?? theme.kinds.generic;
  return {
    ...fromModel,
    ...own,
    color,
    shape: own.shape ?? fromModel.shape ?? kind.shape ?? 'box',
    opacity: own.opacity ?? fromModel.opacity ?? (isGroup ? theme.group.opacity : 1),
  };
}

/**
 * @param {import('../model/normalize.js').EdgeModel} e
 * @param {import('../registry.js').EdgeKindDefinition} kind
 * @param {import('../theme.js').Theme} theme
 * @param {Record<string, Record<string, any>>} styles
 * @returns {import('./scene.js').ResolvedEdgeStyle}
 */
export function resolveEdgeStyle(e, kind, theme, styles) {
  const fromModel = collect(styles, [e.kind, `edge.${e.kind}`, `#${e.id}`]);
  const own = e.style ?? {};
  const color = own.color ?? fromModel.color ?? theme.edgeKinds[e.kind] ?? kind.color ?? theme.edge.color;
  const dash = own.dash ?? own.dashed ?? fromModel.dash ?? fromModel.dashed ?? kind.dash ?? false;
  return {
    ...fromModel,
    ...own,
    color,
    width: own.width ?? fromModel.width ?? kind.width ?? theme.edge.width,
    dash: Boolean(dash),
    arrow: own.arrow ?? fromModel.arrow ?? kind.arrow ?? true,
    particleColor: own.particleColor ?? fromModel.particleColor ?? kind.particleColor ?? color,
    particleSize: own.particleSize ?? fromModel.particleSize ?? kind.particleSize ?? theme.particle.size,
    speed: own.speed ?? fromModel.speed ?? kind.speed ?? 1,
    opacity: own.opacity ?? fromModel.opacity ?? theme.edge.opacity,
  };
}
