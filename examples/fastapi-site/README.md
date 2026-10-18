# systemviz FastAPI example

A FastAPI site that renders a fairly complex order-processing platform with
[systemviz](../../README.md) and streams simulated live traffic into it.

What it shows:

- four stacked layer planes (edge, services, messaging, data) with cross-layer risers
- groups with their own layout direction and a collapsed **box** (`Fulfillment`) to drill into
- queues with capacity and a dead-letter queue, a topic that fans out to four subscribers,
  a stack of worker frames, a configuration tree, long-running services, a retry self-loop,
  gateway ports and custom styles
- live traffic over Server-Sent Events, WebSocket or polling (switch at runtime), with
  phases driven by the server: `normal` → `surge` (queue backlog overflows into the DLQ) →
  `scale-out` (the box expands and two worker nodes plus their edges are added live) →
  `scale-in` → `incident` (payment errors, retries, high latency) → `maintenance`
  (primitive operations on the DLQ and the config tree)
- a server burst that pushes the client into rate mode, a client metrics-driven rate mode,
  replay of the last 30 seconds, an OpenTelemetry (OTLP JSON) sample mapped with
  `@systemviz/adapter-otel`, SVG export, an editable DSL panel and an inspector

## Run

```sh
# 1. build the library once (the page serves packages/systemviz/dist)
corepack pnpm install && corepack pnpm build

# 2. install the Python dependencies
pip install -r examples/fastapi-site/requirements.txt       # fastapi, uvicorn
pip install -r examples/fastapi-site/requirements-dev.txt   # + pytest, httpx, jsonschema

# 3. start the site
cd examples/fastapi-site && python -m app                   # http://127.0.0.1:8000
# or: python -m uvicorn app.main:app --reload --ws websockets-sansio
```

Environment: `SYSTEMVIZ_PORT` (8000), `SYSTEMVIZ_HOST` (127.0.0.1), `SYSTEMVIZ_RELOAD=1`,
`SYSTEMVIZ_DIST` (path to a systemviz `dist` directory).

## Endpoints

| Route | Description |
|---|---|
| `GET /` | the page |
| `GET /api/model` | the live model (scene + applied structural changes) |
| `GET /events?limit&batch_ms` | Server-Sent Events: `data:` frames with one event or `{events:[...]}` |
| `WS /ws` | WebSocket: JSON arrays of events |
| `GET /api/events?since=<ms>&limit` | polling with a cursor |
| `GET /api/otlp?limit` | OTLP/JSON spans of the last traces |
| `GET /api/status` | simulator phase, workers, counters |
| `POST /api/burst?seconds&rps` | temporary traffic burst |
| `POST /api/phase/{name}` | jump to a phase |
| `GET /api/health` | reports whether the library build was found |
| `GET /vendor/systemviz/*`, `/vendor/systemviz-otel/*` | the built library and the OTel adapter |

Event payloads are what `viz.connect()` expects: traversals
`{from, to, kind, status, duration, size, payload, traceId, ts}` and structural events
`{type: "node.add" | "edge.add" | "node.remove" | "group.expand" | "group.collapse" | "primitive.op", ...}`.

## Tests

```sh
cd examples/fastapi-site && python -m pytest -q
```

The tests validate the scene against the published JSON Schema (when the library is
built), exercise every endpoint including the SSE and WebSocket streams, and check that the
simulator only emits traversals along existing edges.

## Troubleshooting

- A yellow banner saying the bundle was not found: run `corepack pnpm build` in the repo root.
- `DeprecationWarning: websockets.legacy`: start uvicorn with `--ws websockets-sansio`
  (already done by `python -m app`).
