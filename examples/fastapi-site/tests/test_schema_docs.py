"""The checked-in JSON Schema (docs/schema/systemviz.schema.json) accepts the documented models."""
import json
import re
from pathlib import Path

import pytest

jsonschema = pytest.importorskip("jsonschema")

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = json.loads((ROOT / "docs/schema/systemviz.schema.json").read_text())
SAMPLES = ROOT / "examples/fastapi-site/app/static/samples"
VALIDATOR = jsonschema.Draft202012Validator(SCHEMA)


def doc_models():
    text = (ROOT / "docs/detailed_dsl.md").read_text()
    blocks = [json.loads(b) for b in re.findall(r"```json\n(.*?)```", text, re.S)]
    return [b for b in blocks if "nodes" in b]


def test_schema_is_valid_draft_2020_12():
    jsonschema.Draft202012Validator.check_schema(SCHEMA)


@pytest.mark.parametrize("model", doc_models(), ids=lambda m: f"{len(m['nodes'])}-nodes")
def test_documented_json_models_match_the_schema(model):
    assert list(VALIDATOR.iter_errors(model)) == []


def test_samples_match_and_invalid_sample_fails():
    assert list(VALIDATOR.iter_errors(json.loads((SAMPLES / "advanced-orthogonal.json").read_text()))) == []
    bad = json.loads((SAMPLES / "invalid.json").read_text())
    paths = {"/".join(map(str, e.absolute_path)) for e in VALIDATOR.iter_errors(bad)}
    # per-type rules: unknown setting / texture (whole entry), non-mesh class, bad color, node fields
    assert paths == {
        "advanced/lights/0/color",
        "advanced/materials/0",
        "advanced/materials/1/type",
        "nodes/1/capacity",
        "nodes/1/orthogonal",
    }

def test_unknown_material_setting_fails_schema():
    model = {"nodes": [{"id": "a"}], "advanced": {"materials": [{"type": "MeshStandardMaterial", "name": "m", "shininess": 3}]}}
    assert list(VALIDATOR.iter_errors(model))
    ok = {"nodes": [{"id": "a"}], "advanced": {"materials": [{"type": "MeshPhongMaterial", "name": "m", "shininess": 3, "side": "double"}]}}
    assert list(VALIDATOR.iter_errors(ok)) == []
