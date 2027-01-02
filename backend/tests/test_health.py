"""Comprehensive API tests for the health endpoints."""


async def test_liveness(client):
    """GET /api/health/live returns 200 with ok status."""
    resp = await client.get("/api/health/live")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


async def test_readiness(client):
    """GET /api/health/ready returns 200 with ok status."""
    resp = await client.get("/api/health/ready")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}


async def test_version_names_the_commit(client, monkeypatch):
    """The rollout compares this with the commit it deployed (docker.yml)."""
    monkeypatch.setenv("GIT_SHA", "abc1234")
    resp = await client.get("/api/health/version")
    assert resp.status_code == 200
    assert resp.json() == "abc1234"
