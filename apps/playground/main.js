import { createSystemViz, createRegistry, svgRenderer, timerSource } from 'systemviz';
import { threeRenderer } from 'systemviz/three';
import { parse } from 'systemviz/dsl';
import { registerDagre } from '@systemviz/layout-dagre';
import { registerElk } from '@systemviz/layout-elk';

const DEMO = `# Demo: an API publishing to a queue, a worker consuming it, and a database.
layer edge z=0 "Edge"
layer services z=1 "Services"
layer data z=2 "Data"

client web "Web client" @edge
gateway gw "API gateway" @edge
service api "Orders API" @services
queue orders "orders" capacity=8 items=[o1, o2] dead-letter=dlq @services
queue dlq "dead letters" capacity=4 @services
service worker "Order worker" long-running @services
topic events "order.events" partitions=3 @services
service mailer "Mailer" @services
service billing "Billing" @services
stack frames "worker stack" capacity=5 items=[main, handle] @services
database db "Postgres" @data
cache redis "Redis" @data

web -> gw : call "HTTPS"
gw -> api : call latency=40
group checkout "Checkout" dir=right {
  api -> orders : publish
  orders -> worker : consume
}
worker -> events : publish
orders -> dlq : enqueue
events -> mailer : consume
events -> billing : consume
worker -> frames : push
frames -> worker : pop
worker -> db : write latency=[20, 120]
api -> redis : read latency=2
api -> db : read latency=25
billing -> db : write latency=1500
worker -> worker : retry

style publish color=#f59e0b dashed latency=8
layout engine=layered dir=down nodeGap=40 rankGap=70 layerGap=160
advanced {
  flags picking
  materials { PhongMaterial default shininess=40 }
  shadow
}
`;

const $ = (id) => document.getElementById(id);
const status = (msg) => ($('status').textContent = msg);
const registry = createRegistry();
registerDagre(registry);
registerElk(registry, { workerUrl: new URL('elkjs/lib/elk-worker.min.js', import.meta.url) });

let viz = null;
let stopTraffic = null;
let lastModel = parse(DEMO);
$('dsl').value = DEMO;

function build() {
  stopTraffic?.();
  stopTraffic = null;
  viz?.dispose();
  const renderer = $('renderer').value === 'svg' ? svgRenderer() : threeRenderer({ camera: $('camera').value, controls: true });
  viz = createSystemViz($('viz'), {
    renderer,
    registry,
    theme: $('theme').value,
    layout: { engine: $('engine').value, direction: $('direction').value },
    traffic: { autoThreshold: 120 },
  });
  viz.on('select', (id) => status(id ? `selected: ${id}\n${JSON.stringify(viz.graph.element(id), null, 1)}` : ''));
  viz.on('error', (e) => status(`error: ${e?.message ?? e}`));
  viz.on('frame', (s) => {
    if (Math.round(s.now) % 500 < 17) $('traffic').textContent = `${stopTraffic ? 'Stop' : 'Start'} traffic (${s.mode}, ${s.particles.length} particles, ${s.eventsPerSecond.toFixed(0)} ev/s)`;
  });
  viz.load(lastModel).then(() => viz.fit()).catch((e) => status(`load error: ${e.message}`));
  window.viz = viz;
}

const flows = [
  ['web', 'gw', 'call'], ['gw', 'api', 'call'], ['api', 'redis', 'read'], ['api', 'db', 'read'],
  ['api', 'orders', 'publish'], ['orders', 'worker', 'consume'], ['worker', 'frames', 'push'], ['worker', 'db', 'write'],
  ['frames', 'worker', 'pop'], ['worker', 'events', 'publish'], ['billing', 'db', 'write'],
];
function produce(tick) {
  const [from, to, kind] = flows[tick % flows.length];
  const err = Math.random() < 0.08;
  // no duration: each edge's latency in the model sets how fast its particles move
  return { from, to, kind, status: err ? 'error' : 'ok', size: Math.random() < 0.2 ? 200000 : 2000, payload: `m${tick}` };
}

$('traffic').onclick = () => {
  if (stopTraffic) {
    stopTraffic();
    stopTraffic = null;
    $('traffic').textContent = 'Start traffic';
    return;
  }
  stopTraffic = viz.connect(timerSource(produce, 180));
};
$('burst').onclick = () => {
  const stop = viz.connect(timerSource((t) => Array.from({ length: 40 }, (_, i) => produce(t * 40 + i)), 50));
  setTimeout(stop, 4000);
};
$('replay').onclick = () => viz.traffic.replay({ from: Date.now() - 10000, speed: 1 });
$('explode').onclick = () => viz.layers.explode(2.5);
$('flat').onclick = () => viz.layers.collapse();
$('fit').onclick = () => { viz.layers.stack(); viz.fit(); };
$('toggle').onclick = () => viz.toggle('checkout');
$('push').onclick = () => viz.op('frames', 'push', `f${Date.now() % 1000}`);
$('pop').onclick = () => viz.op('frames', 'pop');
$('svgExport').onclick = () => {
  const blob = new Blob([viz.toSVG()], { type: 'image/svg+xml' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'systemviz.svg' });
  a.click();
};
$('apply').onclick = () => {
  try {
    lastModel = parse($('dsl').value, { registry });
    viz.load(lastModel).then(() => viz.fit());
    status('model applied');
  } catch (e) {
    status(`DSL error: ${e.message}`);
  }
};
for (const id of ['renderer', 'camera', 'theme']) $(id).onchange = build;
$('engine').onchange = () => viz.relayout({ engine: $('engine').value });
$('direction').onchange = () => viz.relayout({ direction: $('direction').value });
build();
