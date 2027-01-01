"""Saving a login session never waits for the connections of the requests."""

from bouwmeester.core.app import create_app
from bouwmeester.core.database import engine, session_engine


def test_sessions_have_their_own_connections():
    factory = create_app().state.session_store._session_factory
    assert factory.kw["bind"] is session_engine
    assert session_engine.pool is not engine.pool


async def test_a_public_page_makes_no_session(client):
    client.cookies.clear()
    resp = await client.get("/api/public/initiatieven/by-slug/bestaat-niet")
    assert resp.status_code == 404
    assert "set-cookie" not in resp.headers
