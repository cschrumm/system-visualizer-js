// Expandable side panel: Expand/Collapse button, drag handle and arrow keys; the width is remembered.
import { $ } from './common.js';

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
/** Wire the expand button and the resize handle, and restore the saved width. */
export function initSidebar() {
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
}
