// Inspector panel: details and traffic stats of the selected element.
import { $, state, escapeHtml } from './common.js';

export function inspect(id) {
  state.selected = id;
  const viz = state.viz;
  const el = id ? viz.graph.element(id) : null;
  if (!el) {
    $('inspector').innerHTML = '<span class="muted">Click a node.</span>';
    return;
  }
  const stats = viz.traffic.statsFor(id);
  const edges = viz.graph.edgesOf(id).map((e) => `${e.from} → ${e.to} : ${e.kind}`);
  const isGroup = viz.graph.groups.has(id);
  const extra = isGroup ? `<button id="inspToggle">${el.collapsed ? 'Expand' : 'Collapse'} group</button>` : '';
  $('inspector').innerHTML = `
    <div class="row"><strong>${el.label ?? id}</strong> <span class="muted">${el.kind}</span> <button id="inspIsolate">Isolate layer</button> ${extra}</div>
    <div class="muted">${stats ? `<span class="stat">rate ${stats.rate.toFixed(2)}/s</span><span class="stat">errors ${(stats.errorRatio * 100).toFixed(0)}%</span><span class="stat">count ${stats.count}</span><span class="stat">in flight ${stats.inflight}</span>` : 'no traffic yet'}</div>
    ${el.items ? `<div class="muted">items: ${el.items.length}${el.capacity ? ` / ${el.capacity}` : ''}</div>` : ''}
    <pre>${escapeHtml(JSON.stringify(el, null, 1))}</pre>
    <pre>${escapeHtml(edges.join('\n'))}</pre>`;
  $('inspIsolate').onclick = () => viz.layers.isolate(el.layer);
  if (isGroup) $('inspToggle').onclick = () => viz.toggle(id);
}
