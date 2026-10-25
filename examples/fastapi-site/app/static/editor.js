// DSL editor: paste or type, upload a file or pick a sample; everything goes through `validate()`.
import { $, S, state, log, escapeHtml } from './common.js';
import { connect, disconnect } from './transport.js';

/**
 * Validate DSL or JSON text with the library's `validate()`; list the issues,
 * or return the model when it is valid.
 */
function check(text, source) {
  const result = S.validate(text);
  const list = $('dslErrors');
  list.hidden = result.valid;
  list.innerHTML = result.errors
    .map((e) => `<li>${e.line ? `<code>${e.line}:${e.column}</code> ` : ''}${e.path ? `<code>${escapeHtml(e.path)}</code> ` : ''}${escapeHtml(e.message)}</li>`)
    .join('');
  $('dslStatus').textContent = result.valid
    ? `${source}: valid ${result.format.toUpperCase()}`
    : `${source}: ${result.errors.length} problem${result.errors.length === 1 ? '' : 's'}, not loaded`;
  return result.valid ? result.model : null;
}

/** Show a model; `keepCamera` skips framing it (edits of the model on screen). */
function applyModel(model, source, keepCamera = false) {
  // the live stream targets the server's model, so pause it for other models
  if (state.disconnect) disconnect();
  state.custom = true;
  state.model = model;
  state.viz.load(model).then(() => keepCamera || state.viz.fit()).catch((e) => log(`load error: ${e.message}`, 'error'));
  log(`loaded ${source}`);
}

/** Uploaded or sample text: JSON is shown as DSL in the editor, DSL as written. */
function loadText(text, source) {
  const model = check(text, source);
  $('dsl').value = model && /^\s*\{/.test(text) ? S.stringify(model) : text;
  if (model) applyModel(model, source);
}

/** Wire the editor, upload, sample, validate, apply and reset controls. */
export function initEditor() {
  $('upload').onchange = async () => {
    const file = $('upload').files[0];
    if (!file) return;
    loadText(await file.text(), file.name);
    $('upload').value = '';
  };
  $('sample').onchange = async () => {
    const name = $('sample').value;
    if (!name) return;
    loadText(await fetch(`/static/samples/${name}`).then((r) => r.text()), name);
    $('sample').value = '';
  };
  $('validate').onclick = () => check($('dsl').value, 'editor');
  $('clear').onclick = () => {
    $('dsl').value = '';
    $('dslErrors').hidden = true;
    $('dslStatus').textContent = '';
    $('dsl').focus();
  };
  // pasted or typed text is checked shortly after the last change, without loading it
  let checkTimer = 0;
  $('dsl').addEventListener('input', () => {
    clearTimeout(checkTimer);
    checkTimer = setTimeout(() => {
      if ($('dsl').value.trim()) check($('dsl').value, 'editor');
    }, 300);
  });
  $('dsl').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      $('apply').click();
    }
  });
  $('apply').onclick = () => {
    const model = check($('dsl').value, 'editor');
    if (!model) return;
    // an edit of the model on screen keeps the camera; a newly pasted model is framed
    const shown = state.viz.graph.nodes;
    applyModel(model, 'editor', (model.nodes ?? []).some((n) => shown.has(n.id)));
  };
  $('reset').onclick = async () => {
    state.model = await fetch('/api/model').then((r) => r.json());
    state.custom = false;
    $('dsl').value = S.stringify(state.model);
    $('dslErrors').hidden = true;
    state.viz.load(state.model).then(() => state.viz.fit());
    if (!state.disconnect) connect($('transport').value);
    $('dslStatus').textContent = 'reset to the server model';
  };
}
