import asyncio

from app import flows
from app.broker import Broker
from app.model import LiveModel, load_scene
from app.simulator import Simulator, poisson


def make(seed=3):
    model = LiveModel(load_scene())
    broker = Broker()
    sim = Simulator(model, broker, seed=seed, tick=0.01, speed=1000, auto_phases=False)
    return model, broker, sim


def valid(ev, model):
    key = (ev["from"], ev["to"], ev["kind"])
    if key in model.edge_keys():
        return True
    return ev["kind"] == "reply" and model.has_edge(ev["to"], ev["from"])


def test_traces_follow_model_edges():
    model, broker, sim = make()

    async def go():
        events = []
        for flow in ["checkout", "browse", "admin", "fulfill", "dlq-replay"]:
            for _ in range(5):
                events += await sim.run_flow(flow)
        sim._scale_out()
        for _ in range(6):
            events += await sim.run_flow("fulfill")
        sim._scale_in()
        return events

    events = asyncio.run(go())
    assert len(events) > 100
    scaled = {"worker-2", "worker-3"}
    for ev in events:
        assert valid(ev, model) or ev["from"] in scaled or ev["to"] in scaled, ev


def test_scaled_workers_are_used_round_robin():
    model, broker, sim = make()

    async def go():
        sim._scale_out()
        consumers = []
        for _ in range(6):
            events = await sim.run_flow("fulfill")
            consumers.append(events[0]["to"])
        sim._scale_in()
        return consumers

    consumers = asyncio.run(go())
    assert set(consumers) == {"worker", "worker-2", "worker-3"}


def test_scale_out_and_in_events_round_trip():
    model, broker, sim = make()
    base = model.to_json()
    sim._scale_out()
    assert sim.scaled_out and model.workers() == ["worker", "worker-2", "worker-3"]
    published = list(broker.history)
    assert published[0]["type"] == "group.expand"
    assert [e["type"] for e in published].count("node.add") == 2
    sim._scale_in()
    assert model.to_json()["nodes"] == base["nodes"]
    assert model.to_json()["edges"] == base["edges"]
    assert list(broker.history)[-1]["type"] == "group.collapse"


def test_entering_any_other_phase_scales_in():
    model, broker, sim = make()
    sim.set_phase("scale-out")
    assert sim.scaled_out
    sim.set_phase("incident")
    assert not sim.scaled_out and model.workers() == ["worker"]
    assert sim.status()["phase"] == "incident"


def test_hop_generation_is_deterministic_for_a_seed():
    _, _, a = make(seed=11)
    _, _, b = make(seed=11)
    _, _, c = make(seed=12)
    seq = lambda s: [[(h["from"], h["to"], h["kind"]) for h in s.build_hops(f)] for f in ["checkout", "browse", "fulfill"] * 5]
    assert seq(a) == seq(b)
    assert seq(a) != seq(c)


def test_traversal_fields_in_range():
    model, broker, sim = make()
    for flow in ["checkout", "browse", "fulfill", "admin"]:
        for h in sim.build_hops(flow):
            ev = sim.traversal(h, "t")
            lo, hi = h.get("latency") or flows.LATENCY[h["kind"]]
            assert lo <= ev["duration"] <= hi * 4 + 0.1
            slo, shi = h.get("size") or flows.SIZE
            assert slo <= ev["size"] <= shi
            assert ev["status"] in ("ok", "error")


def test_incident_phase_produces_retries():
    model, broker, sim = make()
    sim.set_phase("incident")
    hops = [h for _ in range(30) for h in sim.build_hops("fulfill")]
    assert any(h["kind"] == "retry" for h in hops)
    assert any(h["status"] == "error" for h in hops)


def test_dwell_schedules_fulfillment():
    model, broker, sim = make()

    async def go():
        await sim.run_flow("checkout")
        await asyncio.sleep(0.2)
        return [e for e in broker.history if e.get("kind") == "consume" and e["from"] == "orders"]

    consumes = asyncio.run(go())
    assert consumes and consumes[0]["payload"].startswith("ord-")


def test_poisson_mean():
    import random

    rng = random.Random(1)
    n = 5000
    mean = sum(poisson(rng, 0.7) for _ in range(n)) / n
    assert 0.6 < mean < 0.8


def test_broker_drops_oldest_for_slow_subscribers():
    async def go():
        b = Broker(queue_size=2)
        q = b.subscribe()
        for i in range(3):
            b.publish({"from": "a", "to": "b", "n": i})
        assert q.qsize() == 2 and b.dropped == 1
        first = await q.get()
        assert first[0]["n"] == 1
        assert len(b.history) == 3 and all("ts" in e for e in b.history)
        assert b.since(b.history[0]["ts"] - 1) == list(b.history)
        b.unsubscribe(q)
        assert not b.subscribers

    asyncio.run(go())
