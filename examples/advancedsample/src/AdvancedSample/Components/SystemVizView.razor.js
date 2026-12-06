// JS side of SystemVizView.razor. Uses the SystemViz global from the IIFE bundle.
import { bindPlayout } from '../js/playout.js';

/** `base` with `extra` laid over it, one level deep (theme sections such as `layer` merge). */
function overlay(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra ?? {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? { ...base[k], ...v } : v;
  }
  return out;
}

/** The model's look without the expensive parts: bloom, environment light, shadows and glass. */
function lowQuality(advanced) {
  if (!advanced) return advanced;
  const out = structuredClone(advanced);
  for (const k of ['bloom', 'environment']) if (out[k]) out[k] = { ...out[k], enabled: false };
  if (out.shadow) out.shadow = { ...out.shadow, enabled: false };
  for (const m of out.materials ?? []) if (m.transmission) m.transmission = 0;
  return out;
}

/** Creates a visualizer in `container` and returns a small handle Blazor calls into. */
export function mount(container, dotnet, options = {}) {
  const S = window.SystemViz;
  if (!S) throw new Error('SystemViz global not found: is the systemviz bundle loaded?');
  const renderer = options.renderer === 'svg'
    ? S.svgRenderer({ interactive: true })
    : S.threeRenderer({
      camera: options.camera ?? 'perspective',
      controls: true,
      layerPlanes: options.layerPlanes ?? true,
      pixelRatio: Math.min(options.maxPixelRatio ?? 2, window.devicePixelRatio || 1),
    });
  const base = options.theme === 'light' ? S.lightTheme : S.darkTheme;
  const theme = options.themeOverrides ? overlay(base, options.themeOverrides) : (options.theme ?? 'dark');
  // kinds that keep their own color however much (error) traffic they get
  const exempt = new Set(options.heatExemptKinds ?? []);
  const hooks = exempt.size ? { colorizeNode: (node, stats, th) => (exempt.has(node.kind) ? node.style.color : S.defaultColorizeNode(node, stats, th)) } : undefined;
  const viz = S.createSystemViz(container, { renderer, theme, traffic: options.traffic ?? undefined, hooks });
  const notify = (method, ...args) => dotnet.invokeMethodAsync(method, ...args).catch(() => {});
  viz.on('error', (e) => notify('NotifyError', String(e?.message ?? e)));

  const bound = options.playout ? bindPlayout(viz, { ...options.playout, onResync: (reason) => notify('NotifyResync', reason) }) : null;
  let quality = 'high';
  let fullLook = null;
  let notifiedLoaded = false;

  const applyQuality = () => {
    const meta = viz.graph.meta;
    if (quality === 'low') {
      fullLook ??= meta.advanced;
      meta.advanced = lowQuality(fullLook);
    } else if (fullLook) {
      meta.advanced = fullLook;
      fullLook = null;
    }
    return viz.relayout();
  };

  // rendering and playout health, about once a second
  const interval = options.frameStatsIntervalMs ?? 1000;
  let frames = 0;
  let since = performance.now();
  const offFrame = interval > 0 ? viz.on('frame', (s) => {
    frames++;
    const now = performance.now();
    if (now - since < interval) return;
    const fps = (frames * 1000) / (now - since);
    frames = 0;
    since = now;
    const p = bound?.stats() ?? {};
    notify('NotifyFrameStats', {
      fps: Math.round(fps * 10) / 10,
      particles: s.particles.length,
      eventsPerSecond: Math.round(s.eventsPerSecond),
      lag: Math.round(p.lag ?? 0),
      rate: Math.round((p.rate ?? s.timeline.speed) * 100) / 100,
      holding: Boolean(p.holding),
      pending: p.pending ?? 0,
      late: p.late ?? 0,
      guardHeals: p.guardHeals ?? 0,
      corrections: p.corrections ?? 0,
      unroutable: p.unroutable ?? 0,
      maxDiff: p.maxDiff ?? 0,
    });
  }) : null;

  // a hidden tab stops requestAnimationFrame: the server pauses meanwhile
  const onVisibility = () => notify('NotifyVisibility', document.visibilityState === 'visible');
  document.addEventListener('visibilitychange', onVisibility);
  if (location.hostname === 'localhost') window.viz = viz;

  return {
    async load(model) {
      try {
        // JSON models are parsed; anything else is passed through as DSL text
        let parsed = model;
        try { parsed = JSON.parse(model); } catch { /* DSL text */ }
        await viz.load(parsed);
        viz.fit();
        await dotnet.invokeMethodAsync('NotifyLoaded');
      } catch (e) {
        await dotnet.invokeMethodAsync('NotifyError', String(e?.message ?? e));
      }
    },
    async push(json) {
      if (!bound) throw new Error('push() needs the playout option');
      const message = typeof json === 'string' ? JSON.parse(json) : json;
      const list = Array.isArray(message) ? message : [message];
      try {
        await bound.receive(list);
      } catch (e) {
        notify('NotifyError', String(e?.message ?? e));
        return;
      }
      if (list.some((m) => m?.type === 'reset')) {
        fullLook = null;
        if (quality === 'low') await applyQuality();
        if (!notifiedLoaded) {
          notifiedLoaded = true;
          await notify('NotifyLoaded');
        }
      }
    },
    setSpeed(speed) { viz.traffic.setSpeed(speed); },
    setPaused(paused) { if (paused) viz.traffic.pause(); else viz.traffic.play(); },
    async setQuality(next) {
      if (next === quality) return;
      quality = next;
      await applyQuality();
    },
    fit() { viz.fit(); },
    dispose() {
      document.removeEventListener('visibilitychange', onVisibility);
      offFrame?.();
      bound?.dispose();
      viz.dispose();
      if (window.viz === viz) delete window.viz;
    },
  };
}
