import time

from app import flows
from app.model import LiveModel

BUILTIN_KINDS = {"service", "database", "cache", "queue", "topic", "bus", "stack", "tree", "box", "client", "external", "gateway", "function", "storage", "generic"}


def test_scene_validates_against_published_schema(scene, schema):
    import jsonschema

    jsonschema.Draft202012Validator(schema).validate(scene)


def test_scene_ids_unique_and_references_resolve(scene):
    ids = [n["id"] for n in scene["nodes"]] + [g["id"] for g in scene["groups"]]
    assert len(ids) == len(set(ids))
    layers = {l["id"] for l in scene["layers"]}
    nodes = {n["id"]: n for n in scene["nodes"]}
    groups = {g["id"]: g for g in scene["groups"]}
    for n in scene["nodes"]:
        assert n["layer"] in layers
        assert n["kind"] in BUILTIN_KINDS
        if "deadLetter" in n:
            assert n["deadLetter"] in nodes and nodes[n["deadLetter"]]["kind"] == "queue"
        for port in n.get("ports", []):
            pid, side, *_ = (port.split("/") + [None])[:2]
            assert pid and side in (None, "top", "bottom", "left", "right")
    for g in scene["groups"]:
        assert g["layer"] in layers
        for c in g["children"]:
            assert c in nodes or c in groups
    for e in scene["edges"]:
        assert e["from"] in nodes or e["from"] in groups
        assert e["to"] in nodes or e["to"] in groups
        if "fromPort" in e:
            assert any(p.split("/")[0] == e["fromPort"] for p in nodes[e["from"]].get("ports", []))


def test_scene_is_reasonably_complex(scene):
    assert len(scene["nodes"]) >= 30
    assert len(scene["edges"]) >= 40
    assert len(scene["layers"]) == 4
    kinds = {n["kind"] for n in scene["nodes"]}
    assert {"queue", "topic", "stack", "tree", "database", "cache", "gateway"} <= kinds
    assert any(g.get("kind") == "box" and g.get("collapsed") for g in scene["groups"])
    assert any(e["from"] == e["to"] for e in scene["edges"]), "a retry self-loop is part of the demo"


def test_api_model_matches_scene(client, scene):
    model = client.get("/api/model").json()
    assert {n["id"] for n in model["nodes"]} == {n["id"] for n in scene["nodes"]}
    assert [g["id"] for g in model["groups"]] == [g["id"] for g in scene["groups"]]
    assert [l["id"] for l in model["layers"]] == [l["id"] for l in sorted(scene["layers"], key=lambda l: l["z"])]
    assert {(e["from"], e["to"], e["kind"]) for e in model["edges"]} == {(e["from"], e["to"], e["kind"]) for e in scene["edges"]}
    assert all(e["id"] for e in model["edges"])
    assert model["styles"] == scene["styles"]


def test_live_model_reflects_scale_out_and_in(client):
    status = client.post("/api/phase/scale-out").json()
    assert status["phase"] == "scale-out"
    assert set(status["workers"]) >= {"worker", "worker-2", "worker-3"}
    model = client.get("/api/model").json()
    nodes = {n["id"]: n for n in model["nodes"]}
    assert nodes["worker-2"]["parent"] == "fulfillment"
    assert "worker-2" in next(g for g in model["groups"] if g["id"] == "fulfillment")["children"]
    assert sum(1 for e in model["edges"] if "worker-2" in (e["from"], e["to"])) == 3
    assert not next(g for g in model["groups"] if g["id"] == "fulfillment")["collapsed"]
    status = client.post("/api/phase/normal").json()
    assert status["workers"] == ["worker"]
    model = client.get("/api/model").json()
    assert "worker-2" not in {n["id"] for n in model["nodes"]}
    assert not any("worker-3" in (e["from"], e["to"]) for e in model["edges"])
    assert next(g for g in model["groups"] if g["id"] == "fulfillment")["collapsed"]


def test_unknown_phase_is_404(client):
    r = client.post("/api/phase/nope")
    assert r.status_code == 404
    assert "normal" in r.json()["detail"]


def test_live_model_primitive_ops(scene):
    m = LiveModel(scene)
    m.apply({"type": "primitive.op", "id": "config", "op": "insert", "args": [{"id": "features/dark-mode"}, "features"]})
    assert "features/dark-mode" in m.nodes["config"]["items"]
    m.apply({"type": "primitive.op", "id": "config", "op": "remove", "args": ["features/dark-mode"]})
    assert "features/dark-mode" not in m.nodes["config"]["items"]
    m.apply({"type": "primitive.op", "id": "orders", "op": "enqueue", "args": ["o1"]})
    assert m.nodes["orders"]["items"] == ["o1"]
    m.apply({"type": "primitive.op", "id": "orders", "op": "clear"})
    assert m.nodes["orders"]["items"] == []
    m.reset()
    for ev in flows.scale_out_events():
        assert m.apply(ev)
    assert m.workers() == ["worker", "worker-2", "worker-3"]
    for ev in flows.scale_in_events():
        assert m.apply(ev)
    assert m.to_json()["nodes"] == LiveModel(scene).to_json()["nodes"]
    assert not m.apply({"type": "unknown"})


def test_status_counters_advance(client):
    a = client.get("/api/status").json()
    time.sleep(0.3)
    b = client.get("/api/status").json()
    assert b["eventsPublished"] >= a["eventsPublished"]
    assert b["tracesStarted"] > 0
    assert set(b["phases"]) == {p["name"] for p in flows.PHASES}
