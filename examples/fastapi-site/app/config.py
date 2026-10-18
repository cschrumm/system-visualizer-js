"""Paths and environment configuration."""
from __future__ import annotations

import os
import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
STATIC_DIR = APP_DIR / "static"
SCENE_PATH = APP_DIR / "scene.json"
# app -> fastapi-site -> examples -> repository root
REPO_ROOT = APP_DIR.parents[2]
BUNDLE_NAME = "systemviz.iife.min.js"


def dist_dir() -> Path:
    return Path(os.environ.get("SYSTEMVIZ_DIST", REPO_ROOT / "packages" / "systemviz" / "dist"))


def otel_dist_dir() -> Path:
    return Path(os.environ.get("SYSTEMVIZ_OTEL_DIST", REPO_ROOT / "packages" / "adapter-otel" / "dist"))


def schema_path() -> Path:
    return dist_dir() / "schema.json"


def vendor_status() -> dict:
    dist = dist_dir()
    otel = otel_dist_dir()
    missing: list[str] = []
    if not (dist / BUNDLE_NAME).is_file():
        missing.append(str(dist / BUNDLE_NAME))
    if not (otel / "index.js").is_file():
        missing.append(str(otel / "index.js"))
    return {
        "dist": (dist / BUNDLE_NAME).is_file(),
        "distPath": str(dist),
        "otelDist": (otel / "index.js").is_file(),
        "otelDistPath": str(otel),
        "missing": missing,
        "hint": "run `corepack pnpm install && corepack pnpm build` in the repository root" if missing else None,
        "python": sys.version.split()[0],
    }
