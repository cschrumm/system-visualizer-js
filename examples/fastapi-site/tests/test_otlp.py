import time

from app.otlp import TraceRecorder, to_otlp


def _spans(payload):
    return [s for rs in payload["resourceSpans"] for ss in rs["scopeSpans"] for s in ss["spans"]]


def test_recorder_builds_linked_spans():
    rec = TraceRecorder()
    rec.start("t1")
    rec.record_hop("t1", {"from": "api", "to": "orders", "kind": "publish", "payload": "o1"}, 10.0, 12.0)
    rec.record_hop("t1", {"from": "orders", "to": "worker", "kind": "consume", "payload": "o1"}, 50.0, 60.0)
    rec.record_hop("t1", {"from": "web", "to": "gw", "kind": "call", "status": "error"}, 1.0, 3.0)
    rec.record_hop("t1", {"from": "api", "to": "db", "kind": "read"}, 4.0, 5.0)
    rec.record_hop("t1", {"from": "frames", "to": "worker", "kind": "pop"}, 4.0, 5.0)
    rec.finish("t1")
    payload = rec.export()
    spans = _spans(payload)
    kinds = sorted(s["kind"] for s in spans)
    assert kinds == [2, 3, 3, 4, 5]
    consumer = next(s for s in spans if s["kind"] == 5)
    producer = next(s for s in spans if s["kind"] == 4)
    assert consumer["links"] == [{"traceId": "t1", "spanId": producer["spanId"]}]
    assert consumer["startTimeUnixNano"] == str(50 * 1_000_000)
    server = next(s for s in spans if s["kind"] == 2)
    client = next(s for s in spans if s["kind"] == 3 and s["name"] == "web -> gw")
    assert server["parentSpanId"] == client["spanId"] and server["status"]["code"] == 2
    services = {a["value"]["stringValue"] for rs in payload["resourceSpans"] for a in rs["resource"]["attributes"] if a["key"] == "service.name"}
    assert services == {"api", "worker", "web", "gw"}
    assert to_otlp([]) == {"resourceSpans": []}


def test_otlp_endpoint_shape(client, scene):
    payload = None
    for _ in range(20):
        payload = client.get("/api/otlp?limit=5").json()
        if payload["resourceSpans"]:
            break
        time.sleep(0.1)
    spans = _spans(payload)
    assert spans
    node_ids = {n["id"] for n in scene["nodes"]} | {"worker-2", "worker-3"}
    for rs in payload["resourceSpans"]:
        service = next(a["value"]["stringValue"] for a in rs["resource"]["attributes"] if a["key"] == "service.name")
        assert service in node_ids
    ids = {s["spanId"] for s in spans}
    for s in spans:
        assert s["kind"] in (2, 3, 4, 5)
        assert s["startTimeUnixNano"].isdigit() and s["endTimeUnixNano"].isdigit()
        assert len(s["traceId"]) == 32
        for link in s.get("links", []):
            assert link["spanId"] in ids
