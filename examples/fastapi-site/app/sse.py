"""Server-Sent Events helpers (no third-party dependency needed)."""
from __future__ import annotations

import json
from typing import Any

HEARTBEAT = ": ping\n\n"


def format_sse(data: Any, event: str | None = None, id: str | None = None) -> str:
    lines = []
    if id is not None:
        lines.append(f"id: {id}")
    if event:
        lines.append(f"event: {event}")
    payload = json.dumps(data, separators=(",", ":"))
    for chunk in payload.split("\n"):
        lines.append(f"data: {chunk}")
    return "\n".join(lines) + "\n\n"
