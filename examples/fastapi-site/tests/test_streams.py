import json
import time

STRUCTURAL = {"node.add", "node.remove", "node.update", "edge.add", "edge.remove", "group.expand", "group.collapse", "group.toggle", "primitive.op", "layer.add"}


def _check_event(ev, model):
    assert isinstance(ev.get("ts"), int)
    if "type" in ev and "from" not in ev:
        assert ev["type"] in STRUCTURAL
        if ev["type"] == "node.add":
            assert ev["node"]["id"] and ev["node"].get("kind")
        if ev["type"] == "edge.add":
            assert ev["edge"]["from"] and ev["edge"]["to"]
        return "structural"
    assert ev["from"] in model.nodes and ev["to"] in model.nodes, ev
    key = (ev["from"], ev["to"], ev["kind"])
    reverse = (ev["to"], ev["from"])
    assert key in model.edge_keys() or (ev["kind"] == "reply" and any(k[:2] == reverse for k in model.edge_keys())), ev
    assert ev["status"] in ("ok", "error")
    assert ev["duration"] > 0 and ev["size"] > 0 and ev["traceId"]
    return "traversal"


def _sse_messages(response):
    data = []
    for line in response.iter_lines():
        if line.startswith("data:"):
            data.append(json.loads(line[5:].strip()))
    return data


def test_sse_stream_yields_valid_events(client, app):
    with client.stream("GET", "/events?limit=20&batch_ms=0") as r:
        assert r.status_code == 200
        assert r.headers["content-type"].startswith("text/event-stream")
        assert r.headers["cache-control"] == "no-cache"
        messages = _sse_messages(r)
    assert len(messages) == 20
    kinds = set()
    for msg in messages:
        events = msg["events"] if isinstance(msg, dict) and "events" in msg else [msg]
        for ev in events:
            kinds.add(_check_event(ev, app.state.model))
    assert "traversal" in kinds


def test_sse_batches_events(client):
    with client.stream("GET", "/events?limit=3&batch_ms=100") as r:
        messages = _sse_messages(r)
    assert len(messages) == 3
    assert any(isinstance(m, dict) and "events" in m and len(m["events"]) > 1 for m in messages)


def test_websocket_stream(client, app):
    with client.websocket_connect("/ws") as ws:
        for _ in range(5):
            batch = ws.receive_json()
            assert isinstance(batch, list) and batch
            for ev in batch:
                _check_event(ev, app.state.model)


def test_poll_cursor_only_returns_newer_events(client, app):
    first = client.get("/api/events").json()
    assert "events" in first and isinstance(first["now"], int)
    time.sleep(0.25)
    second = client.get("/api/events", params={"since": first["now"], "limit": 100}).json()
    assert second["events"], "events keep flowing"
    assert all(ev["ts"] > first["now"] for ev in second["events"])
    assert len(second["events"]) <= 100
    for ev in second["events"]:
        _check_event(ev, app.state.model)


def test_burst_endpoint_raises_event_rate(client):
    before = client.get("/api/status").json()["eventsPublished"]
    r = client.post("/api/burst", params={"seconds": 1, "rps": 300})
    assert r.status_code == 202 and r.json()["accepted"]
    assert client.get("/api/status").json()["bursting"] is True
    time.sleep(0.5)
    after = client.get("/api/status").json()["eventsPublished"]
    assert after - before > 100


def test_scale_out_events_arrive_on_the_stream(client, app):
    # The WebSocket test session runs concurrently, so a phase change made while it is open
    # shows up on the stream (TestClient buffers SSE bodies, so SSE cannot be used here).
    with client.websocket_connect("/ws") as ws:
        client.post("/api/phase/scale-out")
        types = []
        for _ in range(200):
            batch = ws.receive_json()
            types += [ev.get("type") for ev in batch]
            if "group.expand" in types and "edge.add" in types:
                break
    client.post("/api/phase/normal")
    assert "node.add" in types and "edge.add" in types and "group.expand" in types
    assert types.index("group.expand") < types.index("node.add") < types.index("edge.add")
    # and the polling endpoint keeps them in its history
    history = client.get("/api/events", params={"since": 0, "limit": 5000}).json()["events"]
    assert any(ev.get("type") == "node.add" for ev in history)
