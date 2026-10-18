"""FastAPI application factory."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from .api import router
from .broker import Broker
from .config import STATIC_DIR, dist_dir, otel_dist_dir, vendor_status
from .model import LiveModel, load_scene
from .otlp import TraceRecorder
from .simulator import Simulator


def create_app(sim_options: dict | None = None, scene: dict | None = None) -> FastAPI:
    options = dict(sim_options or {})

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        model = LiveModel(scene or load_scene())
        broker = Broker()
        sim = Simulator(model, broker, recorder=TraceRecorder(), **options)
        app.state.model = model
        app.state.broker = broker
        app.state.sim = sim
        app.state.loop = asyncio.get_running_loop()  # for thread-safe control from tests
        task = asyncio.create_task(sim.run())
        try:
            yield
        finally:
            sim.stop()
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    app = FastAPI(title="systemviz example", version="0.1.0", lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
    app.include_router(router)
    app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

    for prefix, directory in (("/vendor/systemviz", dist_dir()), ("/vendor/systemviz-otel", otel_dist_dir())):
        if directory.is_dir():
            app.mount(prefix, StaticFiles(directory=directory, follow_symlink=True, check_dir=False), name=prefix.strip("/"))
        else:
            _mount_missing(app, prefix, directory)
    return app


def _mount_missing(app: FastAPI, prefix: str, directory) -> None:
    async def missing(path: str) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": f"{prefix}/{path}: library build not found at {directory}; {vendor_status()['hint']}"})

    app.add_api_route(prefix + "/{path:path}", missing, include_in_schema=False)


app = create_app()
