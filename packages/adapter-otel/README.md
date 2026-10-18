# @systemviz/adapter-otel

Maps OpenTelemetry spans to [systemviz](https://www.npmjs.com/package/systemviz) traversals.

```js
import { sseSource } from 'systemviz';
import { otelSource, spansToTraversals, modelFromSpans } from '@systemviz/adapter-otel';

viz.traffic.emit(spansToTraversals(otlpJson, { aliases: { postgres: 'db' } }));
viz.connect(otelSource(sseSource('/otlp/stream')));
```

| Span kind | Traversal |
|---|---|
| CLIENT | `call` (or `read` for `db.system` spans) from the service to `peer.service` / `server.address` |
| SERVER | `call` from the parent's service or `client.address` when no CLIENT parent is known |
| PRODUCER | `publish` from the service to `messaging.destination.name` |
| CONSUMER | `consume` from the destination to the service, with `attrs.queueDwell` = consumer start − producer end |

Producers and consumers are correlated through span links, then parent ids,
then the same trace and destination.

License: Apache-2.0. No runtime dependencies.
