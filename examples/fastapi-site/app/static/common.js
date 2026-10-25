// Shared helpers and state of the example frontend.
export const $ = (id) => document.getElementById(id);
/** the IIFE bundle (`SystemViz` global), loaded by a classic script before the modules */
export const S = window.SystemViz;

export const state = {
  viz: null,
  model: null,
  disconnect: null,
  transport: 'sse',
  status: {},
  logCount: 0,
  /** true while an uploaded or edited model is shown (the live stream stays paused) */
  custom: false,
};

export function log(text, cls = '') {
  const li = document.createElement('li');
  li.textContent = `${new Date().toLocaleTimeString()} ${text}`;
  if (cls) li.className = cls;
  const list = $('log');
  list.prepend(li);
  while (list.children.length > 25) list.lastChild.remove();
}

export function escapeHtml(s) {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
}
