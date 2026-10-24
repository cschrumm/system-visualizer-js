// Live event stream (SSE, WebSocket or polling) and the simulator status.
import { $, state, log } from './common.js';

export function connect(transport, silent = false) {
  state.disconnect?.();
  state.transport = transport;
  const wsUrl = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  const source = transport === 'ws' ? wsUrl : transport === 'poll' ? { type: 'poll', url: '/api/events', interval: 1000 } : '/events';
  state.disconnect = state.viz.connect(source);
  $('connect').textContent = 'Pause stream';
  if (!silent) log(`connected via ${transport}`);
}

export function disconnect() {
  state.disconnect?.();
  state.disconnect = null;
  $('connect').textContent = 'Resume stream';
  log('stream paused');
}

export async function pollStatus() {
  try {
    state.status = await fetch('/api/status').then((r) => r.json());
    for (const b of document.querySelectorAll('button.phase')) b.classList.toggle('active', b.dataset.phase === state.status.phase);
  } catch {
    /* server gone */
  }
}
