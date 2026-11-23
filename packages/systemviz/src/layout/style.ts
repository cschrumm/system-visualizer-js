// SPDX-License-Identifier: Apache-2.0
import type { EdgeModel, GroupModel, NodeModel } from '../model/normalize.js';
import type { EdgeKindDefinition, KindDefinition } from '../registry.js';
import type { Theme } from '../theme.js';
import type { ResolvedEdgeStyle, ResolvedNodeStyle } from './scene.js';

/**
 * Style resolution: kind defaults < theme < model styles (by kind, then by id) < element style.
 *
 * Model style selectors (keys of `model.styles`):
 * - `service` or `node.service` for node kinds, `edge.publish` or `publish` for edge kinds
 * - `#id` for a single element, `group` / `group.box` for groups, `layer.services` for layers
 */

function collect(styles: Record<string, Record<string, any>>, selectors: string[]) {
  const out: Record<string, any> = {};
  for (const s of selectors) if (styles[s]) Object.assign(out, styles[s]);
  return out;
}

export function resolveNodeStyle(
  el: NodeModel | GroupModel,
  kind: KindDefinition,
  theme: Theme,
  styles: Record<string, Record<string, any>>,
  isGroup = false,
): ResolvedNodeStyle {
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

export function resolveEdgeStyle(
  e: EdgeModel,
  kind: EdgeKindDefinition,
  theme: Theme,
  styles: Record<string, Record<string, any>>,
): ResolvedEdgeStyle {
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
    latency: e.latency ?? own.latency ?? fromModel.latency ?? kind.latency,
    opacity: own.opacity ?? fromModel.opacity ?? theme.edge.opacity,
  };
}
