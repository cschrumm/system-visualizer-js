# Payments pipeline · systemviz Blazor Server example

A .NET 11 Blazor Web App (Interactive Server) that visualizes a simulated
card-payments platform in 3D with systemviz:

- A **payment feed** publishes fictitious transactions into four queues.
- Between the queues, four pools of workers process them: **authorizers**,
  **FX converters**, **fraud screeners** and **ledger writers**.
- Each pool **autoscales** with the depth of its queue: new instances appear
  dim, light up after a two-second warm-up, and turn amber while they drain.
- Workers call **external web APIs** on a raised "internet" layer (Card Network,
  FX Rates, Risk Scoring). The ledger writers commit rows to **SQL Server**.
- Failures (timeouts, 503s, deadlocks, poison messages) retry with backoff on a
  self-loop, then land in the **dead-letter queue of the queue they came from**:
  each queue has one, an upright column of red letters standing in front of it.
  A replay sends every letter back into its own queue, where the stage that
  failed tries it again.
- A **live HUD** shows each stage's queue depth against its scale-out
  threshold, instance states, rates, its dead letters and failure share,
  latencies, throughput, an event log, the latest ledger rows and the incoming
  feed.

Everything runs in-process: no Docker, no network calls, no database. The
simulation is deterministic (seeded), so a run can be replayed exactly.

It is a sample only: it is not part of the npm packages or the pnpm workspace.

## Run

```sh
# 1. build the library once (the page serves packages/systemviz/dist)
corepack pnpm install && corepack pnpm build

# 2. start the site
dotnet run --project examples/advancedsample/src/AdvancedSample   # http://localhost:5167
# or from the repo root: corepack pnpm example:blazor
```

It needs the .NET 11 SDK named in `global.json`. `SYSTEMVIZ_DIST` (or the
`SystemViz:Dist` setting) points at another systemviz `dist` directory. If the
bundle is missing, the page says so and the log warns. To use another port, run
`dotnet run --project examples/advancedsample/src/AdvancedSample -- --urls http://localhost:5170`.

## Controls

| Control | What it does |
|---|---|
| ▶ / ❚❚ | pause or resume the simulation; particles freeze where they are |
| 0.1× … 3× | slow the whole feed down, or speed it up: the simulation and the particles change pace together |
| Feed | payments per second the feed sends (before the slow wave and any surge) |
| Black Friday | a 25 s surge of extra payments: queues fill, pools scale out to their maximum |
| Chaos | degrade one dependency: Risk API outage, Card network degraded, SQL throttling |
| Autopilot | a demo script (Normal → Black Friday → Risk API outage → Recovery) that runs until you touch a control |
| DLQ replay / purge | send every dead letter back into the queue it failed from, or drop the letters of all four DLQs |
| Reset | a fresh simulation |
| Fit, Quality, HUD | frame the scene; drop bloom, shadows, environment light and glass on slower GPUs; hide or show the panels |

Drag to orbit, scroll to zoom, click a node to fly to it (Escape flies back). The
chip in the bottom-right corner of the scene shows the frame rate, the particles
in flight and how far the page trails the server; hover it for the playout's
repair counters, which stay at zero when the picture matches the simulation.

## Dead-letter queues

Every queue has its own dead-letter queue (DLQ), standing in front of it in the
scene. A stage gives up on a payment after a fatal error or after its retries
run out, and sends it to the DLQ of the queue it read the payment from:

| Stage | Reads from | Dead letters go to | Typical failures |
|---|---|---|---|
| Authorizers | `payments.received` | `payments.received.dlq` | malformed card data (poison, never retried), Card Network timeouts after the retries |
| FX converters | `payments.authorized` | `payments.authorized.dlq` | unsupported currency (`XTS`) |
| Fraud screeners | `payments.converted` | `payments.converted.dlq` | Risk API timeouts after the retries; the "Risk API outage" chaos preset fills it quickly |
| Ledger writers | `payments.screened` | `payments.screened.dlq` | duplicate key (SQL error 2627), deadlocks after the retries |

What you see:

- A failure is a red dashed particle from the worker to its DLQ.
- The letters stack up as red blocks in an upright column, oldest at the
  bottom. Past 12, a `+n` badge on top counts the rest.
- **Replay** sends the letters that have landed back into their own queue,
  oldest first, five per second per DLQ: an amber particle runs from each DLQ
  to its queue along a dashed `move` edge. The stage that failed takes each
  payment up again. A poison payment fails again and returns to the DLQ; a
  payment that hit an outage usually goes through.
- **Purge** drops the letters that have landed in all four DLQs. Letters still
  in flight land afterwards.
- Each stage card in the HUD shows the letters waiting in its own DLQ, the ones
  in flight (`+n`) and the share of its last minute's payments that it
  dead-lettered. The control bar (`DLQs`), the "Dead letters" KPI and the
  throughput chart's red strip show the totals.

## How it is put together

```
PipelineSimulation (C#, discrete events, sim time)
  │  events stamped with their sim time `t`
  ▼
PipelineSession (one per browser tab; a single loop every 100 ms)
  │  `reset` and `batch` messages, speed and pause markers in-stream
  ▼  JS interop (SignalR), awaited: slow links push back
SystemVizView.razor.js ──► playout.js ──► systemviz (viz.connect, traffic.setSpeed)
```

- **The simulation** (`Simulation/`) is a discrete-event model. Payments arrive
  as a Poisson process; each hop has a demo-paced duration (consume ~0.4 s,
  API call and reply ~0.3 s each, publish ~0.4 s at 1×). The output depends
  only on the seed and the commands, never on how often the loop ticks.
- **The session** (`Runtime/PipelineSession.cs`, scoped, so one per circuit)
  owns the simulation on a single loop. It advances sim time by the real time
  elapsed × the speed, and writes the new events as one pre-serialized message.
  Speed and pause changes go into the stream as `sim.speed` markers, so the page
  applies them at the exact sim time. The session pauses itself while the tab
  is hidden, while the circuit is disconnected, and while the page lags behind.
- **The page** (`Components/Pages/Home.razor`) pumps the stream into
  `SystemVizView` and renders the HUD from immutable snapshots four times a
  second.
- **The playout** (`wwwroot/js/playout.js`) applies each event when its own
  clock reaches the event's `t`, 250 ms behind the server. Its clock advances
  with the frame's dt × the same rate as the systemviz traffic engine
  (`viz.traffic.setSpeed`), so a particle crosses its edge in exactly the
  event's duration of sim time, at any speed. Queue items therefore land and
  leave in the same order as in the simulation.
  - A **guard** repairs the one race the timing allows, a consume that
    overtakes its own message's arrival.
  - **Checkpoints** in the stream compare queue depths as a last safety net.

### The scene

`Data/pipeline.json` is a regular systemviz model, valid in strict mode.

- **Layout.** The `manual` layout engine pins every node and every worker pool
  (groups with `x`/`y`), so pools grow and shrink around their centers while
  nothing else moves.
- **Queues** are upright (`orthogonal`) with an explicit size: their message
  columns rise to twelve slots and a `+n` badge, without relayouts.
- **Dead-letter queues** stand in a row in front of their queues. The row is the
  scene's front edge, so growing pools never resize the ground. Their letters
  are red (the `itemColor` style), and a `move` edge leads from each one back
  into its queue.
- **The `advanced` block** sets the night look: an ACES tone mapping, a room
  environment for the metal and glass, fog that hides the ground's edge, a dark
  lit ground with a grid, bloom for the particles, and accent lights per zone.
- **The `x-pipeline` block** wires the simulation to the scene: stage ids,
  pools, queues, each stage's DLQ, dependencies, ports and the instance template. Strict mode
  ignores `x-` keys; the C# side and the tests read it, so the ids live in one
  place.

### Stream protocol

```json
{"type":"reset","epoch":3,"t":61000,"speed":1,"paused":false,"model":{ "…the model with the live instances…": 0 }}
{"type":"batch","epoch":3,"now":62000,"events":[
  {"t":61130,"type":"node.add","node":{"id":"screener-5","parent":"pool-fraud", "…": 0}},
  {"t":61131.2,"from":"payments.converted","to":"screener-2","kind":"consume","status":"ok","duration":384.2,"payload":"TX-100742","traceId":"…"},
  {"t":61200,"from":"payments.converted.dlq","to":"payments.converted","kind":"move","status":"ok","duration":461.3,"payload":"TX-100733","traceId":"…"},
  {"t":61500,"type":"sim.speed","speed":0.25,"paused":false},
  {"t":62000,"type":"sim.checkpoint","depths":{"payments.received":14,"payments.received.dlq":3}}]}
```

Traversals and structural events are systemviz events with an extra `t`
field. A replay is one `move` traversal per dead letter: systemviz takes it out
of the DLQ when the particle leaves and puts it into the queue when it lands.
`sim.*` markers are consumed by the playout and never reach the library.

### Tuning

Every number of the simulation is in the `Simulation` section of
`appsettings.json` (`SimulationOptions`): the seed, the feed (`BaseRate`,
`SurgeExtraRate`, `PoisonRate`, ...), the demo pacing of each hop (`Timing`),
the autoscaler (`Autoscaling`: warm-up, cooldown, window), the per-stage pool
bounds (`Stages`), each dependency's latency and failure profile
(`Dependencies`), the chaos presets (`Chaos`), the replay of each DLQ (`Dlq`)
and the autopilot phases. Every setting has a default; set only what you
change. For example, more dead letters and a slower replay:

```json
"Simulation": {
  "Seed": 7,
  "Feed": { "PoisonRate": 0.05 },
  "Dependencies": { "sqlserver": { "FatalRate": 0.02 } },
  "Dlq": { "ReplayPerSecond": 2, "Redrive": { "MinMs": 600, "MaxMs": 700 } }
}
```

The options are checked against the scene at startup, and the site refuses to
start with a list of the problems.

### Project layout

| Path | What it holds |
|---|---|
| `src/AdvancedSample/Data/pipeline.json` | the scene, its look (`advanced`) and its wiring (`x-pipeline`) |
| `src/AdvancedSample/Simulation/` | the discrete-event simulation: `PipelineSimulation` (commands, snapshot), `Stage` (workers, retries, dead letters, autoscaling), `DlqRedrive` (replay of one DLQ), `MessageQueue`, `PaymentFeed`, `ExternalDependency`, `SqlServerSink`, `Autopilot`, `VizEvents` (the wire format) |
| `src/AdvancedSample/Runtime/` | `PipelineSession`, one per browser tab, and the circuit handler that pauses it while disconnected |
| `src/AdvancedSample/Components/SystemVizView.razor(.js)` | a reusable systemviz component for Blazor |
| `src/AdvancedSample/Components/Hud/` | the control bar, KPI strip, stage cards, chart, activity log and telemetry chip |
| `src/AdvancedSample/wwwroot/js/playout.js` | the playout buffer, queue guard and drift monitor |
| `tests/AdvancedSample.Tests/` | the xUnit suite and the recorded golden stream |

## Tests

```sh
cd examples/advancedsample && dotnet test --solution AdvancedSample.slnx   # or: corepack pnpm test:dotnet
```

The xUnit suite (`tests/AdvancedSample.Tests`) checks the simulation:

- it is deterministic, whatever the step size;
- every payment stays accounted for;
- the autoscaler respects its bounds and timings;
- every stage dead-letters into its own queue's DLQ, a replay moves each DLQ's
  letters back into that queue in order and at its pace, and a purge clears
  every DLQ (`DeadLetterTests`);
- the event stream is consistent with the scene: every traversal finds its edge,
  every message is taken off a queue only after it has landed there, and the
  visual queues match every checkpoint.

It also checks the session: real time × speed, pause reasons, in-stream
markers, resets and the backlog guard.

`GoldenStreamTests` records a scripted 40 s run (scaling, failures into all
four DLQs, a replay and a purge) to `Fixtures/advanced-stream.golden.json.gz`,
and fails when the simulation's output changes. After an intended change, regenerate it with
`UPDATE_GOLDEN=1 dotnet test` and commit the fixture.

The root vitest suite (`test/scenario/advanced-example.test.js`):

- validates the scene, lays it out, and grows and shrinks a pool;
- unit-tests the playout;
- replays the recorded stream through the page's playout into a headless
  systemviz. That run must find every edge, need no repairs, and match every
  checkpoint exactly.

CI builds the sample (Release, warnings as errors) and runs both suites.

## Troubleshooting

- **A yellow banner says the bundle is missing**: run `corepack pnpm build` in
  the repository root, or set `SYSTEMVIZ_DIST`.
- **The page shows an old look after a library change**: rebuild, then reload
  with the cache bypassed (Ctrl+Shift+R).
- **The site does not start**: install the SDK from `global.json`; free port
  5167 or pass `-- --urls`; read the log for a list of problems in
  `pipeline.json` or the `Simulation` settings.
- **The build fails while the site runs**: stop the running copy first. Both
  use the project's `obj/` folder.
- **The telemetry chip counts repairs** (hover it): the counters stay at 0
  while the page keeps up. Frames longer than about 250 ms ÷ the speed (about
  80 ms at 3×) can let a message be taken off a queue before its particle has
  landed. The guard then repairs it, and the queue is still right. Busy
  browsers and screenshots of the page cause such frames. Reload to reset the
  counters.
- **`GoldenStreamTests` fails**: the simulation's output changed. If you meant
  it, run `UPDATE_GOLDEN=1 dotnet test` and commit the fixture.
