"""Fan-out of simulator events to SSE / WebSocket subscribers plus a ring buffer for polling."""
from __future__ import annotations

import asyncio
import time
from collections import deque
from typing import Any

Event = dict[str, Any]


class Broker:
    def __init__(self, history: int = 5000, queue_size: int = 1000):
        self.history: deque[Event] = deque(maxlen=history)
        self.subscribers: set[asyncio.Queue] = set()
        self.queue_size = queue_size
        self.published = 0
        self.dropped = 0

    @staticmethod
    def now_ms() -> int:
        return int(time.time() * 1000)

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=self.queue_size)
        self.subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self.subscribers.discard(q)

    def publish(self, events: Event | list[Event]) -> list[Event]:
        """Stamp `ts`, record and fan out one batch. Slow subscribers drop their oldest batch."""
        batch = [events] if isinstance(events, dict) else list(events)
        if not batch:
            return batch
        now = self.now_ms()
        for ev in batch:
            ev.setdefault("ts", now)
            self.history.append(ev)
        self.published += len(batch)
        for q in list(self.subscribers):
            if q.full():
                try:
                    q.get_nowait()
                    self.dropped += 1
                except asyncio.QueueEmpty:
                    pass
            q.put_nowait(batch)
        return batch

    def since(self, ts: int, limit: int = 500) -> list[Event]:
        out = [ev for ev in self.history if ev.get("ts", 0) > ts]
        return out[-limit:]

    def recent(self, window_ms: int = 1000, limit: int = 500) -> list[Event]:
        return self.since(self.now_ms() - window_ms, limit)
