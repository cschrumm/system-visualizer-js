// systemviz FastAPI example frontend. Uses the IIFE bundle (`SystemViz` global).
import { $, S, state, log, escapeHtml } from './common.js';
import { connect, disconnect, pollStatus } from './transport.js';
import { inspect } from './inspector.js';
import { initEditor } from './editor.js';
import { initSidebar } from './sidebar.js';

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
initEditor();
initSidebar();
init();
