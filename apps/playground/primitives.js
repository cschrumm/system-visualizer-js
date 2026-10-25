// Queues, stacks and trees growing and shrinking, flat and `orthogonal` side by side.
import { createSystemViz } from 'systemviz';
import { threeRenderer } from 'systemviz/three';

const $ = (id) => document.getElementById(id);

/** Grow steps from empty to full; the demo bounces between the two. */
const STEPS = 12;
const START = 6;
/** Tree growth: [parent path, child name], removed again in reverse order. */
const TREE = [
  ['root', 'api'], ['root', 'data'], ['root/api', 'v1'], ['root/data', 'db'], ['root/api', 'v2'], ['root/data', 'cache'],
  ['root/api/v1', 'users'], ['root/data/db', 'pool'], ['root/api/v1', 'orders'], ['root', 'jobs'], ['root/jobs', 'mail'], ['root/data/db', 'replica'],
];
/** [queue, stack, tree] ids per layer */
const FLAT = ['fq', 'fs', 'ft'];
const UPRIGHT = ['oq', 'os', 'ot'];

const range = (n, prefix) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

function model(minScale) {
  const queue = range(START, 'm');
  const stack = range(START, 'f');
  const tree = ['root', ...TREE.slice(0, START).map(([p, n]) => `${p}/${n}`)];
  const trio = ([q, s, t], layer, orthogonal) => [
    { id: q, kind: 'queue', label: orthogonal ? 'queue (orthogonal)' : 'queue (flat)', layer, capacity: STEPS, items: queue, orthogonal },
    { id: s, kind: 'stack', label: orthogonal ? 'stack (orthogonal)' : 'stack (flat)', layer, items: stack, orthogonal },
    { id: t, kind: 'tree', label: orthogonal ? 'tree (orthogonal)' : 'tree (flat)', layer, items: tree, orthogonal },
  ];
  // one floor: the orthogonal trio at the back, the flat one in front of it, and a layer
  // stacked right above them (each layer laid out on its own and centered) that the columns must clear
  return {
    version: 1,
    layers: [
      { id: 'floor', z: 0, label: 'orthogonal (back) and flat (front)' },
      { id: 'above', z: 1, label: 'layer above' },
    ],
    nodes: [
      ...trio(UPRIGHT, 'floor', true).map((n) => ({ ...n, uprightMinScale: minScale })),
      ...trio(FLAT, 'floor', false),
      { id: 'reader', kind: 'service', label: 'reader', layer: 'above' },
      { id: 'cache', kind: 'cache', label: 'cache', layer: 'above' },
    ],
    edges: [...UPRIGHT.map((id) => ({ from: id, to: 'reader', kind: 'read' })), { from: 'reader', to: 'cache', kind: 'write' }],
    layout: { engine: 'grid', columns: 3, nodeGap: 70, layerGap: 160, strategy: 'independent' },
  };
}

const viz = createSystemViz($('viz'), {
  renderer: threeRenderer({ camera: $('camera').value, controls: true }),
});
window.viz = viz;
let level = START;
let direction = 1;
let seq = START;

/** One grow (+1) or shrink (-1) step on every queue, stack and tree; false at either end. */
function step(d) {
  if ((d > 0 && level >= STEPS) || (d < 0 && level <= 0)) return false;
  for (const [q, s, t] of [FLAT, UPRIGHT]) {
    if (d > 0) {
      const [parent, name] = TREE[level];
      viz.op(q, 'enqueue', `m${seq}`);
      viz.op(s, 'push', `f${seq}`);
      viz.op(t, 'insert', name, parent);
    } else {
      const [parent, name] = TREE[level - 1];
      viz.op(q, 'dequeue');
      viz.op(s, 'pop');
      viz.op(t, 'remove', `${parent}/${name}`);
    }
  }
  level += d;
  seq++;
  return true;
}

let timer = null;
function play(on) {
  clearInterval(timer);
  timer = on ? setInterval(() => {
    if (!step(direction)) {
      direction = -direction;
      step(direction);
    }
  }, 900) : null;
  $('play').textContent = on ? 'Pause' : 'Play';
}

function status() {
  const scene = viz.scene;
  if (!scene) return;
  const lines = [`level ${level} / ${STEPS} (${direction > 0 ? 'growing' : 'shrinking'})`, ''];
  for (const id of UPRIGHT) {
    const n = scene.nodeById.get(id);
    if (!n) continue;
    const count = viz.graph.getNode(id).items?.length ?? 0;
    lines.push(`${id.padEnd(3)} items ${String(count).padStart(2)}  scale ${(n.meta?.scale ?? 1).toFixed(2)}  rise ${Math.round(n.rise ?? 0)}`);
  }
  lines.push('');
  for (const l of scene.layers) lines.push(`${l.id.padEnd(8)} z ${String(Math.round(l.z)).padStart(4)}  raised ${Math.round(l.shift ?? 0)}`);
  $('status').textContent = lines.join('\n');
}

$('play').onclick = () => play(!timer);
$('grow').onclick = () => { play(false); step(1); };
$('shrink').onclick = () => { play(false); step(-1); };
$('fit').onclick = () => viz.fit();
$('camera').onchange = () => viz.renderer.setCamera($('camera').value);
$('minScale').onchange = () => {
  const uprightMinScale = Number($('minScale').value);
  viz.update((g) => { for (const id of UPRIGHT) g.updateNode(id, { uprightMinScale }); });
};
viz.on('layout', status);
viz.on('op', status);
setInterval(status, 500);

await viz.load(model(Number($('minScale').value)));
viz.fit();
status();
play(true);
