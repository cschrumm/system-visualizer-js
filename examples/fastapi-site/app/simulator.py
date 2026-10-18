"""Asyncio traffic simulator: traces that follow the model's edges, phases and structural changes."""
from __future__ import annotations

import asyncio
import math
import random
import time
from typing import Any

from . import flows
from .broker import Broker
from .model import LiveModel
from .otlp import TraceRecorder


def poisson(rng: random.Random, lam: float) -> int:
    """Knuth's algorithm; fine for the small rates used here."""
    if lam <= 0:
        return 0
    L = math.exp(-lam)
    k, p = 0, 1.0
    while True:
        p *= rng.random()
        if p <= L:
            return k
        k += 1


class Simulator:
    def __init__(self, model: LiveModel, broker: Broker, *, seed: int = 7, tick: float = 0.1, speed: float = 1.0, recorder: TraceRecorder | None = None, auto_phases: bool = True):
        self.model = model
        self.broker = broker
        self.rng = random.Random(seed)
        self.tick = tick
        self.speed = speed
        self.recorder = recorder or TraceRecorder()
        self.auto_phases = auto_phases
        self.phase = flows.PHASES[0]
        self.phase_started = time.monotonic()
        self.tasks: set[asyncio.Task] = set()
        self.traces_started = 0
        self.orders = 0
        self.scaled_out = False
        self._burst_until = 0.0
        self._burst_rps = 0.0
        self._next_dlq_replay = time.monotonic() + 20
        self._stopped = False
        self._worker_rr = 0

    # ------------------------------------------------------------------ loop
    async def run(self) -> None:
        try:
            while not self._stopped:
                await asyncio.sleep(self.tick)
                self.step()
        except asyncio.CancelledError:
            pass
        finally:
            self.stop()

    def stop(self) -> None:
        self._stopped = True
        for t in list(self.tasks):
            t.cancel()
        self.tasks.clear()

    def step(self, now: float | None = None) -> None:
        """One tick: advance the phase machine and spawn traces (public for tests)."""
        now = time.monotonic() if now is None else now
        if self.auto_phases and now - self.phase_started >= self.phase["seconds"]:
            idx = flows.PHASES.index(self.phase)
            self._enter_phase(flows.PHASES[(idx + 1) % len(flows.PHASES)], now)
        rates = dict(self.phase["rates"])
        if now < self._burst_until:
            rates["checkout"] = rates.get("checkout", 0) + self._burst_rps
        for flow, rate in rates.items():
            for _ in range(poisson(self.rng, rate * self.tick)):
                self.spawn(flow)
        if now >= self._next_dlq_replay:
            self._next_dlq_replay = now + 20
            self.spawn("dlq-replay")

    # --------------------------------------------------------------- phases
    def set_phase(self, name: str) -> dict:
        phase = flows.PHASE_BY_NAME.get(name)
        if phase is None:
            raise KeyError(name)
        self._enter_phase(phase, time.monotonic())
        return self.status()

    def _enter_phase(self, phase: dict, now: float) -> None:
        if self.scaled_out and phase.get("structural") != "scale_out":
            self._scale_in()
        self.phase = phase
        self.phase_started = now
        action = phase.get("structural")
        if action == "scale_out":
            self._scale_out()
        elif action == "scale_in":
            self._scale_in()
        elif action == "maintenance":
            self._maintenance()

    def _scale_out(self) -> None:
        if self.scaled_out:
            return
        events = flows.scale_out_events()
        for ev in events:
            self.model.apply(ev)
        self.broker.publish(events)
        self.scaled_out = True

    def _scale_in(self) -> None:
        if not self.scaled_out:
            return
        events = flows.scale_in_events()
        for ev in events:
            self.model.apply(ev)
        self.broker.publish(events)
        self.scaled_out = False

    def _maintenance(self) -> None:
        events = flows.maintenance_events()
        for ev in events:
            self.model.apply(ev)
        self.broker.publish(events)
        self._track(asyncio.create_task(self._later(5.0, flows.maintenance_cleanup_events)))

    async def _later(self, seconds: float, build) -> None:
        await asyncio.sleep(seconds / self.speed)
        events = build()
        for ev in events:
            self.model.apply(ev)
        self.broker.publish(events)

    def burst(self, seconds: float = 3.0, rps: float = 150.0) -> None:
        self._burst_until = time.monotonic() + seconds
        self._burst_rps = rps

    # --------------------------------------------------------------- traces
    def spawn(self, flow: str) -> asyncio.Task | None:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return None
        task = loop.create_task(self.run_flow(flow))
        self._track(task)
        return task

    def _track(self, task: asyncio.Task) -> None:
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    def build_hops(self, flow: str, order_id: str | None = None) -> list[dict]:
        if flow == "checkout":
            return flows.checkout_flow(self.rng, order_id or self._order_id())
        if flow == "browse":
            return flows.browse_flow(self.rng)
        if flow == "admin":
            return flows.admin_flow(self.rng)
        if flow == "fulfill":
            workers = self.model.workers() or ["worker"]
            worker = workers[self._worker_rr % len(workers)]
            self._worker_rr += 1
            return flows.fulfill_flow(self.rng, order_id or self._order_id(), worker, self.phase["payment_error"])
        if flow == "dlq-replay":
            return flows.dlq_replay_flow(order_id or self._order_id())
        raise KeyError(flow)

    def _order_id(self) -> str:
        self.orders += 1
        return f"ord-{self.orders:05d}"

    async def run_flow(self, flow: str, order_id: str | None = None) -> list[dict]:
        """Emit the hops of one flow as traversals; returns the emitted events."""
        self.traces_started += 1
        trace_id = f"{self.traces_started:024x}"[:32].rjust(32, "0")
        hops = self.build_hops(flow, order_id)
        emitted: list[dict] = []
        self.recorder.start(trace_id)
        try:
            for h in hops:
                ev = self.traversal(h, trace_id)
                start = time.time() * 1000
                await asyncio.sleep(ev["duration"] / 1000 / self.speed)
                self.broker.publish(ev)
                self.recorder.record_hop(trace_id, h, start, start + ev["duration"])
                emitted.append(ev)
                if h["kind"] == "publish" and h["to"] == "orders" and flow != "fulfill":
                    lo, hi = self.phase["dwell"]
                    dwell = self.rng.uniform(lo, hi) / self.speed
                    self._track(asyncio.get_running_loop().create_task(self._fulfill_later(dwell, h["payload"])))
        finally:
            self.recorder.finish(trace_id)
        return emitted

    async def _fulfill_later(self, dwell: float, order_id: str) -> None:
        await asyncio.sleep(dwell)
        await self.run_flow("fulfill", order_id)

    def traversal(self, h: dict, trace_id: str) -> dict:
        kind = h["kind"]
        lo, hi = h.get("latency") or flows.LATENCY.get(kind, (10, 40))
        factor = self.phase["latency_factor"] if (h["from"] in ("payments", "worker") and h["to"] in ("payments", "psp")) else 1.0
        duration = round(self.rng.uniform(lo, hi) * factor, 1)
        slo, shi = h.get("size") or flows.SIZE
        ev: dict[str, Any] = {
            "from": h["from"],
            "to": h["to"],
            "kind": kind,
            "status": h.get("status", "ok"),
            "duration": duration,
            "size": int(self.rng.uniform(slo, shi)),
            "traceId": trace_id,
        }
        if h.get("payload") is not None:
            ev["payload"] = h["payload"]
        if h.get("label"):
            ev["attrs"] = {"label": h["label"]}
        return ev

    # --------------------------------------------------------------- status
    def status(self) -> dict:
        now = time.monotonic()
        return {
            "phase": self.phase["name"],
            "phaseEndsIn": max(0.0, round(self.phase["seconds"] - (now - self.phase_started), 1)),
            "phases": [p["name"] for p in flows.PHASES],
            "workers": self.model.workers(),
            "boxCollapsed": bool(self.model.groups.get("fulfillment", {}).get("collapsed", False)),
            "subscribers": len(self.broker.subscribers),
            "eventsPublished": self.broker.published,
            "tracesStarted": self.traces_started,
            "activeTraces": len(self.tasks),
            "bursting": now < self._burst_until,
            "speed": self.speed,
        }
