"""Record simulated traces as OpenTelemetry spans and export OTLP JSON."""
from __future__ import annotations

import secrets
from collections import deque

KIND = {"SERVER": 2, "CLIENT": 3, "PRODUCER": 4, "CONSUMER": 5}


def new_id(nbytes: int) -> str:
    return secrets.token_hex(nbytes)


class TraceRecorder:
    """Keeps the spans of the last N traces."""

    def __init__(self, keep: int = 50):
        self.traces: deque[dict] = deque(maxlen=keep)
        self._open: dict[str, dict] = {}
        self._producers: dict[tuple[str, str], str] = {}  # (traceId, payload) -> producer spanId

    def start(self, trace_id: str) -> None:
        self._open[trace_id] = {"traceId": trace_id, "spans": []}

    def finish(self, trace_id: str) -> None:
        t = self._open.pop(trace_id, None)
        if t and t["spans"]:
            self.traces.append(t)

    def record_hop(self, trace_id: str, h: dict, start_ms: float, end_ms: float) -> None:
        t = self._open.get(trace_id)
        if t is None:
            return
        kind = h["kind"]
        status = {"code": 2, "message": "error"} if h.get("status") == "error" else {"code": 1}
        attrs: dict = {}
        if kind in ("call",):
            client_id = new_id(8)
            t["spans"].append(self._span(trace_id, client_id, None, h["from"], f"{h['from']} -> {h['to']}", "CLIENT", start_ms, end_ms, {"peer.service": h["to"], "server.address": h["to"]}, status))
            t["spans"].append(self._span(trace_id, new_id(8), client_id, h["to"], h.get("label") or f"handle {h['from']}", "SERVER", start_ms + 1, end_ms - 1, {"client.address": h["from"]}, status))
        elif kind in ("read", "write"):
            attrs = {"db.system": "postgres" if h["to"] in ("db", "warehouse", "search") else "redis", "peer.service": h["to"], "db.operation": kind}
            t["spans"].append(self._span(trace_id, new_id(8), None, h["from"], f"{kind} {h['to']}", "CLIENT", start_ms, end_ms, attrs, status))
        elif kind in ("publish", "enqueue"):
            span_id = new_id(8)
            attrs = {"messaging.system": "systemviz", "messaging.destination.name": h["to"], "messaging.operation": "publish"}
            if h.get("payload") is not None:
                attrs["messaging.message.id"] = str(h["payload"])
                self._producers[(trace_id, str(h["payload"]))] = span_id
            t["spans"].append(self._span(trace_id, span_id, None, h["from"], f"{h['to']} publish", "PRODUCER", start_ms, end_ms, attrs, status))
        elif kind in ("consume", "dequeue"):
            attrs = {"messaging.system": "systemviz", "messaging.destination.name": h["from"], "messaging.operation": "process"}
            links = []
            producer = self._producers.get((trace_id, str(h.get("payload"))))
            if producer:
                links.append({"traceId": trace_id, "spanId": producer})
            span = self._span(trace_id, new_id(8), None, h["to"], f"{h['from']} process", "CONSUMER", start_ms, end_ms, attrs, status)
            span["links"] = links
            t["spans"].append(span)
        # push / pop / retry / reply are internal to the demo and not exported

    @staticmethod
    def _span(trace_id, span_id, parent, service, name, kind, start_ms, end_ms, attrs, status) -> dict:
        return {
            "traceId": trace_id,
            "spanId": span_id,
            "parentSpanId": parent,
            "service": service,
            "name": name,
            "kind": kind,
            "start": start_ms,
            "end": max(end_ms, start_ms),
            "attributes": attrs,
            "status": status,
            "links": [],
        }

    def export(self, limit: int = 20) -> dict:
        return to_otlp(list(self.traces)[-limit:])


def _attr(key: str, value) -> dict:
    if isinstance(value, bool):
        return {"key": key, "value": {"boolValue": value}}
    if isinstance(value, int):
        return {"key": key, "value": {"intValue": str(value)}}
    if isinstance(value, float):
        return {"key": key, "value": {"doubleValue": value}}
    return {"key": key, "value": {"stringValue": str(value)}}


def to_otlp(traces: list[dict]) -> dict:
    """Group recorded spans by service into an OTLP/JSON `resourceSpans` payload."""
    by_service: dict[str, list[dict]] = {}
    for t in traces:
        for s in t["spans"]:
            by_service.setdefault(s["service"], []).append(s)
    resource_spans = []
    for service, spans in by_service.items():
        resource_spans.append(
            {
                "resource": {"attributes": [_attr("service.name", service)]},
                "scopeSpans": [
                    {
                        "scope": {"name": "systemviz-example-simulator"},
                        "spans": [
                            {
                                "traceId": s["traceId"],
                                "spanId": s["spanId"],
                                **({"parentSpanId": s["parentSpanId"]} if s["parentSpanId"] else {}),
                                "name": s["name"],
                                "kind": KIND[s["kind"]],
                                "startTimeUnixNano": str(int(s["start"] * 1_000_000)),
                                "endTimeUnixNano": str(int(s["end"] * 1_000_000)),
                                "attributes": [_attr(k, v) for k, v in s["attributes"].items()],
                                "status": s["status"],
                                "links": s.get("links", []),
                            }
                            for s in spans
                        ],
                    }
                ],
            }
        )
    return {"resourceSpans": resource_spans}
