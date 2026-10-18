import json

import pytest
from fastapi.testclient import TestClient

from app.config import SCENE_PATH, schema_path
from app.main import create_app

# fast simulator: short ticks and 20x shorter sleeps
SIM_OPTIONS = {"seed": 1, "tick": 0.02, "speed": 20}


@pytest.fixture(scope="module")
def app():
    return create_app(sim_options=SIM_OPTIONS)


@pytest.fixture(scope="module")
def client(app):
    with TestClient(app) as c:
        yield c


@pytest.fixture
def scene():
    return json.loads(SCENE_PATH.read_text(encoding="utf-8"))


@pytest.fixture
def schema():
    path = schema_path()
    if not path.is_file():
        pytest.skip(f"{path} not found; run `corepack pnpm build` to validate against the published schema")
    return json.loads(path.read_text(encoding="utf-8"))
