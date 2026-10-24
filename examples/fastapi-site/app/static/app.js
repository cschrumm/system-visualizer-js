// systemviz FastAPI example frontend. Uses the IIFE bundle (`SystemViz` global).
const $ = (id) => document.getElementById(id);
const S = window.SystemViz;

const state = {
  viz: null,
  model: null,
  disconnect: null,
  transport: 'sse',
  status: {},
  logCount: 0,
  /** true while an uploaded or edited model is shown (the live stream stays paused) */
  custom: false,
};

async function init() {
  const health = await fetch('/api/health').then((r) => r.json()).catch(() => ({}));
  if (!S || window.__svMissing) {
    const b = $('banner');
    b.hidden = false;
    b.innerHTML = `<strong>Library bundle not found.</strong> Expected <code>${health.distPath ?? 'packages/systemviz/dist'}/systemviz.iife.min.js</code>. Run <code>corepack pnpm install &amp;&amp; corepack pnpm build</code> in the repository root and reload.`;
    return;
  }
  state.model = await fetch('/api/model').then((r) => r.json());
  $('dsl').value = S.stringify(state.model);
  // the view controls start from the model's own layout options
  if (state.model.layout?.engine) $('engine').value = state.model.layout.engine;
  if (state.model.layout?.direction) $('direction').value = state.model.layout.direction;
  build();
  connect($('transport').value);
  setInterval(pollStatus, 2000);
  pollStatus();
}

function build() {
  state.disconnect?.();
  state.disconnect = null;
  state.viz?.dispose();
  const svgMode = $('renderer').value === 'svg';
  $('layerModeWrap').hidden = !svgMode;
  $('cameraWrap').hidden = svgMode;
  for (const el of $('layerOps').querySelectorAll('button:not(#fit)')) el.disabled = svgMode;
  const renderer = svgMode
    ? S.svgRenderer({ layerMode: $('layerMode').value, interactive: true })
    : S.threeRenderer({ camera: $('camera').value, controls: true, picking: true });
  const viz = S.createSystemViz($('viz'), {
    renderer,
    theme: $('theme').value,
    layout: { engine: $('engine').value, direction: $('direction').value },
    traffic: { autoThreshold: 150, maxParticles: 1500 },
  });
  state.viz = viz;
  window.viz = viz;
  viz.on('select', (id) => inspect(id));
  viz.on('error', (e) => log(`error: ${e?.message ?? e}`, 'error'));
  viz.on('change', (c) => { if (c.structural) log(`structural change: ${c.type}`, 'structural'); });
  viz.on('op', ({ node, op }) => log(`op ${op} on ${node}`));
  viz.on('layout', (scene) => {
    const sel = $('isolate');
    const current = sel.value;
    sel.innerHTML = '<option value="">all layers</option>' + scene.layers.map((l) => `<option value="${l.id}">${l.label ?? l.id}</option>`).join('');
    sel.value = current;
    if (state.selected) inspect(state.selected);
  });
  let lastStatus = 0;
  viz.on('frame', (s) => {
    if (s.now - lastStatus < 250) return;
    lastStatus = s.now;
    const tl = s.timeline;
    $('status').textContent = `phase ${state.status.phase ?? '…'} (${state.status.phaseEndsIn ?? '?'} s) · workers ${(state.status.workers ?? []).length} · traffic ${s.mode} · ${s.particles.length} particles · ${s.eventsPerSecond.toFixed(0)} ev/s · ${tl.mode}${tl.mode === 'replay' ? ` ${tl.playing ? '▶' : '⏸'} ×${tl.speed} ${new Date(tl.time).toLocaleTimeString()}` : ''}`;
  });
  viz.load(state.model).then(() => viz.fit()).catch((e) => log(`load error: ${e.message}`, 'error'));
  if (state.transport && state.disconnect === null && state.model && !state.custom) connect(state.transport, true);
}

// ------------------------------------------------------------------ transport
function connect(transport, silent = false) {
  state.disconnect?.();
  state.transport = transport;
  const wsUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  const source = transport === 'ws' ? wsUrl : transport === 'poll' ? { type: 'poll', url: '/api/events', interval: 1000 } : '/events';
  state.disconnect = state.viz.connect(source);
  $('connect').textContent = 'Pause stream';
  if (!silent) log(`connected via ${transport}`);
}

function disconnect() {
  state.disconnect?.();
  state.disconnect = null;
  $('connect').textContent = 'Resume stream';
  log('stream paused');
}

async function pollStatus() {
  try {
    state.status = await fetch('/api/status').then((r) => r.json());
    for (const b of document.querySelectorAll('button.phase')) b.classList.toggle('active', b.dataset.phase === state.status.phase);
  } catch {
    /* server gone */
  }
}

// ----------------------------------------------------------------- inspector
function inspect(id) {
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

function log(text, cls = '') {
  const li = document.createElement('li');
  li.textContent = `${new Date().toLocaleTimeString()} ${text}`;
  if (cls) li.className = cls;
  const list = $('log');
  list.prepend(li);
  while (list.children.length > 25) list.lastChild.remove();
}

function escapeHtml(s) {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
}

// ------------------------------------------------------------------ controls
for (const id of ['renderer', 'layerMode']) $(id).onchange = build;
// switching the camera or theme keeps the viz (and the camera views) instead of rebuilding it
$('camera').onchange = () => (state.viz?.renderer?.setCamera ? state.viz.renderer.setCamera($('camera').value) : build());
$('theme').onchange = () => (state.viz ? state.viz.setTheme($('theme').value) : build());
$('engine').onchange = () => state.viz.relayout({ engine: $('engine').value });
$('direction').onchange = () => state.viz.relayout({ direction: $('direction').value });
$('explode').onclick = () => state.viz.layers.explode(2.5);
$('flatten').onclick = () => state.viz.layers.collapse();
$('stack').onclick = () => state.viz.layers.stack();
$('fit').onclick = () => state.viz.fit();
$('isolate').onchange = () => state.viz.layers.isolate($('isolate').value || null);
$('fade').onclick = () => {
  const keep = $('isolate').value;
  for (const l of state.viz.scene.layers) state.viz.layers.fade(l.id, keep && l.id !== keep ? 0.2 : 1);
};
$('transport').onchange = () => connect($('transport').value);
$('connect').onclick = () => (state.disconnect ? disconnect() : connect($('transport').value));
for (const b of document.querySelectorAll('button.phase')) {
  b.onclick = async () => {
    await fetch(`/api/phase/${b.dataset.phase}`, { method: 'POST' });
    log(`phase → ${b.dataset.phase}`);
    pollStatus();
  };
}
$('burst').onclick = async () => {
  await fetch('/api/burst?seconds=4&rps=200', { method: 'POST' });
  log('server burst: 200 checkouts/s for 4 s');
};
$('metrics').onclick = () => {
  const viz = state.viz;
  const rates = { 'web->gw': 40, 'gw->api': 35, 'api->orders': 20, 'orders->worker': 20 };
  for (const [edge, rate] of Object.entries(rates)) viz.traffic.setRate(edge, rate, { errorRatio: edge === 'api->orders' ? 0.1 : 0.02 });
  log('client rate mode for 6 s (metrics driven)');
  setTimeout(() => {
    for (const edge of Object.keys(rates)) viz.traffic.setRate(edge, 0);
    viz.traffic.setMode($('mode').value);
  }, 6000);
};
$('mode').onchange = () => state.viz.traffic.setMode($('mode').value);
$('replay').onclick = () => {
  state.viz.traffic.replay({ from: Date.now() - 30000, speed: Number($('replaySpeed').value) });
  log('replaying the last 30 s');
};
$('replayPause').onclick = () => {
  const tl = state.viz.traffic.timeline;
  if (tl.playing) state.viz.traffic.pause();
  else state.viz.traffic.play();
  $('replayPause').textContent = tl.playing ? 'Play' : 'Pause';
};
$('replaySpeed').oninput = () => state.viz.traffic.setSpeed(Number($('replaySpeed').value));
$('live').onclick = () => {
  state.viz.traffic.live();
  $('replayPause').textContent = 'Pause';
  log('back to live');
};
$('otel').onclick = async () => {
  try {
    const [payload, mod] = await Promise.all([fetch('/api/otlp?limit=5').then((r) => r.json()), import('/vendor/systemviz-otel/index.js')]);
    const traversals = mod.spansToTraversals(payload);
    const now = Date.now();
    const t0 = traversals.length ? traversals[0].ts : now;
    for (const t of traversals) t.ts = now + (t.ts - t0);
    state.viz.traffic.emit(traversals);
    const counts = new Map();
    for (const t of traversals) counts.set(`${t.from} → ${t.to} : ${t.kind}`, (counts.get(`${t.from} → ${t.to} : ${t.kind}`) ?? 0) + 1);
    $('inspector').innerHTML = `<div><strong>OpenTelemetry sample</strong> <span class="muted">${traversals.length} traversals from ${payload.resourceSpans.length} resources</span></div><pre>${escapeHtml([...counts].map(([k, v]) => `${v} × ${k}`).join('\n'))}</pre>`;
    log(`emitted ${traversals.length} traversals from OTLP spans`);
  } catch (e) {
    log(`OTel sample failed: ${e.message} (is packages/adapter-otel built?)`, 'error');
  }
};
$('export').onclick = () => {
  const blob = new Blob([state.viz.toSVG()], { type: 'image/svg+xml' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'systemviz.svg' });
  a.click();
  URL.revokeObjectURL(a.href);
};
$('toggleBox').onclick = () => state.viz.toggle('fulfillment');
$('push').onclick = () => state.viz.op('frames', 'push', `f${(state.logCount++).toString(36)}`);
$('pop').onclick = () => state.viz.op('frames', 'pop');
$('treeInsert').onclick = () => state.viz.op('config', 'insert', { id: `features/flag-${state.logCount++}`, label: `flag-${state.logCount}` }, 'features');
$('treeRemove').onclick = () => {
  const items = state.viz.graph.nodes.get('config')?.items ?? [];
  const last = [...items].reverse().find((x) => typeof x === 'string' && x.startsWith('features/'));
  if (last) state.viz.op('config', 'remove', last);
};
$('dlqClear').onclick = () => state.viz.op('orders-dlq', 'clear');
// ------------------------------------------------------- DSL, upload, validation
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

// ------------------------------------------------------- expandable side panel
const SIDEBAR_MIN = 280;
const SIDEBAR_KEY = 'systemviz-example.sidebarWidth';
const sidebarMax = () => Math.max(SIDEBAR_MIN, window.innerWidth - 320);
let sidebarWidth = 380;
function setSidebarWidth(px, remember = true) {
  const w = Math.round(Math.min(sidebarMax(), Math.max(SIDEBAR_MIN, px)));
  sidebarWidth = w;
  document.body.style.setProperty('--sidebar-w', `${w}px`);
  const wide = w > 520;
  document.body.classList.toggle('sidebar-wide', wide);
  $('expandSidebar').textContent = wide ? 'Collapse ⇤' : 'Expand ⇥';
  $('expandSidebar').setAttribute('aria-pressed', String(wide));
  if (remember) {
    try { localStorage.setItem(SIDEBAR_KEY, String(w)); } catch { /* storage unavailable */ }
  }
}
$('expandSidebar').onclick = () => setSidebarWidth(sidebarWidth > 520 ? 380 : window.innerWidth * 0.55);
$('sidebarResizer').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  $('sidebarResizer').setPointerCapture(e.pointerId);
  document.body.classList.add('resizing');
  const move = (ev) => setSidebarWidth(ev.clientX, false);
  const up = (ev) => {
    $('sidebarResizer').removeEventListener('pointermove', move);
    $('sidebarResizer').removeEventListener('pointerup', up);
    document.body.classList.remove('resizing');
    setSidebarWidth(ev.clientX);
  };
  $('sidebarResizer').addEventListener('pointermove', move);
  $('sidebarResizer').addEventListener('pointerup', up);
});
$('sidebarResizer').addEventListener('keydown', (e) => {
  const step = e.shiftKey ? 80 : 20;
  if (e.key === 'ArrowLeft') setSidebarWidth(sidebarWidth - step);
  else if (e.key === 'ArrowRight') setSidebarWidth(sidebarWidth + step);
});
window.addEventListener('resize', () => {
  if (sidebarWidth > sidebarMax()) setSidebarWidth(sidebarMax(), false);
});
try {
  const saved = Number(localStorage.getItem(SIDEBAR_KEY));
  if (saved) setSidebarWidth(saved, false);
} catch { /* storage unavailable */ }

init();
