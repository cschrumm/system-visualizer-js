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
