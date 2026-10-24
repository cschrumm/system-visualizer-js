import pytest
from fastapi.testclient import TestClient

from app.config import BUNDLE_NAME, dist_dir
from app.main import create_app


def test_index_served_and_references_bundle(client):
    r = client.get("/")
    assert r.status_code == 200
    assert "text/html" in r.headers["content-type"]
    assert f"/vendor/systemviz/{BUNDLE_NAME}" in r.text
    assert "/static/app.js" in r.text
    assert client.get("/static/app.js").status_code == 200
    # app.js imports the other frontend modules
    for module in ("common", "transport", "inspector", "editor", "sidebar"):
        assert f"./{module}.js" in client.get("/static/app.js").text
        assert client.get(f"/static/{module}.js").status_code == 200
    assert client.get("/static/styles.css").status_code == 200


def test_health_reports_dist(client):
    h = client.get("/api/health").json()
    assert h["ok"] is True
    assert h["distPath"] == str(dist_dir())
    assert isinstance(h["dist"], bool) and isinstance(h["missing"], list)


def test_vendor_bundle_served(client):
    if not (dist_dir() / BUNDLE_NAME).is_file():
        pytest.skip("library not built")
    r = client.get(f"/vendor/systemviz/{BUNDLE_NAME}")
    assert r.status_code == 200
    assert "javascript" in r.headers["content-type"]
    assert "SystemViz" in r.text[:2000]
    assert client.get("/vendor/systemviz/schema.json").status_code == 200
    assert client.get("/vendor/systemviz-otel/index.js").status_code == 200


def test_missing_dist_gives_a_helpful_404(monkeypatch):
    monkeypatch.setenv("SYSTEMVIZ_DIST", "/nonexistent/systemviz-dist")
    monkeypatch.setenv("SYSTEMVIZ_OTEL_DIST", "/nonexistent/otel-dist")
    app = create_app(sim_options={"tick": 0.5})
    with TestClient(app) as c:
        r = c.get(f"/vendor/systemviz/{BUNDLE_NAME}")
        assert r.status_code == 404
        assert "pnpm build" in r.json()["detail"]
        h = c.get("/api/health").json()
        assert h["dist"] is False and h["hint"]
        assert c.get("/").status_code == 200


def test_upload_controls_and_samples(client):
    html = client.get("/").text
    for element_id in ('id="upload"', 'id="sample"', 'id="validate"', 'id="dslErrors"'):
        assert element_id in html
    for name in ("advanced-orthogonal.json", "orthogonal.sv", "invalid.json"):
        assert name in html
        assert client.get(f"/static/samples/{name}").status_code == 200
    sample = client.get("/static/samples/advanced-orthogonal.json").json()
    assert any(n.get("orthogonal") for n in sample["nodes"])


def test_samples_match_the_schema(client):
    jsonschema = pytest.importorskip("jsonschema")
    if not (dist_dir() / "schema.json").is_file():
        pytest.skip("library not built")
    import json

    schema = json.loads((dist_dir() / "schema.json").read_text())
    good = client.get("/static/samples/advanced-orthogonal.json").json()
    jsonschema.validate(good, schema)
    bad = client.get("/static/samples/invalid.json").json()
    assert list(jsonschema.Draft202012Validator(schema).iter_errors(bad))


def test_expandable_sidebar_and_paste_editor(client):
    html = client.get("/").text
    for element_id in ('id="expandSidebar"', 'id="sidebarResizer"', 'id="dsl"', 'id="clear"', "placeholder="):
        assert element_id in html
    assert "--sidebar-w" in client.get("/static/styles.css").text
