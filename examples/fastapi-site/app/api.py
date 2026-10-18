"""HTTP, SSE and WebSocket endpoints."""
from __future__ import annotations

import asyncio
import json

from fastapi import APIRouter, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

from . import flows
from .config import STATIC_DIR, vendor_status
from .sse import HEARTBEAT, format_sse

router = APIRouter()


@router.get("/", include_in_schema=False)
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@router.get("/api/health")
async def health() -> dict:
    return {"ok": True, **vendor_status()}


@router.get("/api/model")
async def model(request: Request) -> JSONResponse:
    return JSONResponse(request.app.state.model.to_json())


@router.get("/api/events")
async def poll_events(request: Request, since: int | None = Query(default=None), limit: int = Query(default=500, ge=1, le=5000)) -> dict:
    broker = request.app.state.broker
    events = broker.since(since, limit) if since is not None else broker.recent(1000, limit)
    return {"events": events, "now": broker.now_ms()}


@router.get("/events")
async def sse_events(request: Request, limit: int | None = Query(default=None, ge=1), batch_ms: int = Query(default=50, ge=0, le=1000)):
    broker = request.app.state.broker

    async def generate():
        q = broker.subscribe()
        sent = 0
        try:
            yield "retry: 1000\n\n"
            while limit is None or sent < limit:
                try:
                    batch = await asyncio.wait_for(q.get(), timeout=15.0)
                except asyncio.TimeoutError:
                    yield HEARTBEAT
                    continue
                if batch_ms:
                    await asyncio.sleep(batch_ms / 1000)
                    while not q.empty():
                        batch = batch + q.get_nowait()
                payload = batch[0] if len(batch) == 1 else {"events": batch}
                yield format_sse(payload)
                sent += 1
        finally:
            broker.unsubscribe(q)

    return StreamingResponse(generate(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@router.websocket("/ws")
async def ws_events(websocket: WebSocket) -> None:
    broker = websocket.app.state.broker
    await websocket.accept()
    q = broker.subscribe()

    async def reader() -> None:
        try:
            while True:
                await websocket.receive_text()
        except Exception:
            pass

    reader_task = asyncio.create_task(reader())
    try:
        while not reader_task.done():
            try:
                batch = await asyncio.wait_for(q.get(), timeout=1.0)
            except asyncio.TimeoutError:
                continue
            await websocket.send_text(json.dumps(batch, separators=(",", ":")))
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        reader_task.cancel()
        broker.unsubscribe(q)


@router.get("/api/otlp")
async def otlp(request: Request, limit: int = Query(default=20, ge=1, le=200)) -> dict:
    return request.app.state.sim.recorder.export(limit)


@router.get("/api/status")
async def status(request: Request) -> dict:
    return request.app.state.sim.status()


@router.post("/api/burst", status_code=202)
async def burst(request: Request, seconds: float = Query(default=3.0, gt=0, le=60), rps: float = Query(default=150.0, gt=0, le=2000)) -> dict:
    request.app.state.sim.burst(seconds, rps)
    return {"accepted": True, "seconds": seconds, "rps": rps}


@router.post("/api/phase/{name}")
async def set_phase(request: Request, name: str) -> dict:
    if name not in flows.PHASE_BY_NAME:
        raise HTTPException(status_code=404, detail=f"unknown phase {name!r}; one of {list(flows.PHASE_BY_NAME)}")
    return request.app.state.sim.set_phase(name)


@router.get("/api/flows")
async def list_flows() -> dict:
    return {"flows": ["checkout", "browse", "admin", "fulfill", "dlq-replay"], "phases": flows.PHASES}
