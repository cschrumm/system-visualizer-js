---
"systemviz": minor
---

Represent how long operations take, so particles show their relative speed.
- **`latency` in the model:** edges take `latency` (ms, or a `[min, max]` range sampled per particle), and so do `styles` entries and `registerEdgeKind()`. In DSL: `api -> db : read latency=25` or `style edge.read latency=5`. A traversal's own `duration` still wins. Particles in rate mode use it too.
- **`traffic.timeScale`:** picks how real durations map to screen time: `'log'` (the new default, where 2 ms, 25 ms and 1.5 s all look different), `'linear'` (true ratios, with `factor` and `max`), `'clamp'`, or a function. `createTimeScale()` is exported, and each particle carries its real time as `particle.duration`.
- **Behavior change:** durations used to be clamped to `minTravel`..`maxTravel`, so anything under 350 ms looked the same. Pass `traffic: { timeScale: 'clamp' }` to keep that.
- `validateModel()` reports a `latency` that is not a non-negative number or an ordered `[min, max]` pair.
