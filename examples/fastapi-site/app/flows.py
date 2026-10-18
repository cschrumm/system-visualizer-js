"""Declarative traffic flows and the phase schedule of the simulator."""
from __future__ import annotations

import random
from typing import Any

Hop = dict[str, Any]

# latency ranges (ms) per edge kind
LATENCY = {
    "call": (20, 80),
    "read": (5, 30),
    "write": (10, 50),
    "publish": (5, 20),
    "consume": (5, 20),
    "enqueue": (5, 20),
    "push": (1, 5),
    "pop": (1, 5),
    "retry": (100, 300),
    "reply": (5, 15),
}
SIZE = (400, 6000)
SCALE_OUT_WORKERS = ["worker-2", "worker-3"]

PHASES: list[dict] = [
    {"name": "normal", "seconds": 45, "rates": {"checkout": 2.5, "browse": 3.0, "admin": 0.2}, "dwell": (0.5, 3.0), "payment_error": 0.03, "latency_factor": 1.0},
    {"name": "surge", "seconds": 20, "rates": {"checkout": 5.0, "browse": 3.0, "admin": 0.2}, "dwell": (3.0, 6.0), "payment_error": 0.05, "latency_factor": 1.3},
    {"name": "scale-out", "seconds": 25, "rates": {"checkout": 5.0, "browse": 3.0, "admin": 0.2}, "dwell": (0.2, 0.8), "payment_error": 0.03, "latency_factor": 1.0, "structural": "scale_out"},
    {"name": "scale-in", "seconds": 5, "rates": {"checkout": 2.5, "browse": 3.0, "admin": 0.2}, "dwell": (0.5, 2.0), "payment_error": 0.03, "latency_factor": 1.0, "structural": "scale_in"},
    {"name": "incident", "seconds": 20, "rates": {"checkout": 2.5, "browse": 3.0, "admin": 0.2}, "dwell": (0.5, 3.0), "payment_error": 0.6, "latency_factor": 4.0},
    {"name": "maintenance", "seconds": 10, "rates": {"checkout": 1.0, "browse": 2.0, "admin": 0.5}, "dwell": (0.5, 2.0), "payment_error": 0.03, "latency_factor": 1.0, "structural": "maintenance"},
]
PHASE_BY_NAME = {p["name"]: p for p in PHASES}


def hop(frm: str, to: str, kind: str = "call", *, payload=None, status: str = "ok", size=None, latency=None, label=None) -> Hop:
    return {"from": frm, "to": to, "kind": kind, "payload": payload, "status": status, "size": size, "latency": latency, "label": label}


def checkout_flow(rng: random.Random, order_id: str) -> list[Hop]:
    entry = rng.choice(["web", "mobile"])
    return [
        hop(entry, "gw"),
        hop("gw", "auth"),
        hop("gw", "api"),
        hop("api", "auth", label="verify"),
        hop("auth", "sessions", "read"),
        hop("api", "redis", "read"),
        hop("api", "pricing"),
        hop("pricing", "redis", "read"),
        hop("api", "inventory"),
        hop("inventory", "db", "read"),
        hop("api", "fraud"),
        hop("api", "db", "write"),
        hop("api", "orders", "publish", payload=order_id),
        hop("api", "gw", "reply"),
        hop("gw", entry, "reply"),
    ]


def fulfill_flow(rng: random.Random, order_id: str, worker: str, payment_error: float) -> list[Hop]:
    base = worker == "worker"
    hops = [hop("orders", worker, "consume", payload=order_id)]
    if base:
        hops += [hop(worker, "frames", "push", payload="handle"), hop(worker, "frames", "push", payload="charge")]
        failed = rng.random() < payment_error
        hops.append(hop(worker, "payments", status="error" if failed else "ok"))
        if failed:
            hops.append(hop("payments", "payments", "retry", status="error"))
            hops.append(hop(worker, "payments"))
        hops.append(hop("payments", "psp", size=(1000, 4000)))
        hops += [hop("frames", worker, "pop"), hop("frames", worker, "pop")]
    hops += [hop(worker, "db", "write")]
    if base:
        hops += [hop(worker, "shipments", "publish", payload=order_id), hop("shipments", "shipping", "consume", payload=order_id)]
    hops += [hop(worker, "events", "publish", payload=order_id)]
    # downstream of the topic subscribers (the fan-out events->subscriber itself happens client-side)
    hops += [
        hop("mailer", "emails", "publish", payload=f"mail-{order_id}"),
        hop("emails", "notifier", "consume", payload=f"mail-{order_id}"),
        hop("notifier", "smtp"),
        hop("analytics", "warehouse", "write"),
        hop("indexer", "search", "write"),
        hop("recommender", "redis", "write"),
    ]
    return hops


def browse_flow(rng: random.Random) -> list[Hop]:
    entry = rng.choice(["web", "web", "mobile"])
    hops = []
    if entry == "web":
        hops += [hop("web", "cdn", label="static", size=(200_000, 1_500_000)), hop("cdn", "s3", "read", size=(200_000, 1_500_000))]
    hops += [
        hop(entry, "gw"),
        hop("gw", "catalog"),
        hop("catalog", "config", "read"),
        hop("catalog", "db", "read"),
        hop("catalog", "s3", "read"),
        hop("gw", entry, "reply"),
    ]
    return hops


def admin_flow(rng: random.Random) -> list[Hop]:
    return [hop("gw", "catalog"), hop("thumbnailer", "s3", "write", size=(50_000, 300_000))]


def dlq_replay_flow(order_id: str) -> list[Hop]:
    return [hop("orders-dlq", "replayer", "consume", payload=order_id), hop("replayer", "orders", "publish", payload=order_id)]


def scale_out_events(workers=SCALE_OUT_WORKERS) -> list[dict]:
    events: list[dict] = [{"type": "group.expand", "id": "fulfillment"}]
    for i, w in enumerate(workers, start=2):
        events.append({"type": "node.add", "node": {"id": w, "kind": "service", "label": f"Order worker {i}", "layer": "services", "parent": "fulfillment", "longRunning": True}})
        events.append({"type": "edge.add", "edge": {"from": "orders", "to": w, "kind": "consume"}})
        events.append({"type": "edge.add", "edge": {"from": w, "to": "db", "kind": "write"}})
        events.append({"type": "edge.add", "edge": {"from": w, "to": "events", "kind": "publish"}})
    return events


def scale_in_events(workers=SCALE_OUT_WORKERS) -> list[dict]:
    return [{"type": "node.remove", "id": w} for w in workers] + [{"type": "group.collapse", "id": "fulfillment"}]


def maintenance_events() -> list[dict]:
    return [
        {"type": "primitive.op", "id": "orders-dlq", "op": "clear"},
        {"type": "primitive.op", "id": "config", "op": "insert", "args": [{"id": "features/dark-mode", "label": "dark-mode"}, "features"]},
    ]


def maintenance_cleanup_events() -> list[dict]:
    return [{"type": "primitive.op", "id": "config", "op": "remove", "args": ["features/dark-mode"]}]
