"""A value Postgres refuses is a fault in the request, not a 500."""

import logging

import pytest


@pytest.mark.parametrize(
    ("method", "path", "kwargs"),
    [
        ("PUT", "/api/nodes/{node}", {"json": {"title": None}}),
        ("PUT", "/api/tasks/{task}", {"json": {"priority": None}}),
        ("GET", "/api/nodes", {"params": {"search": "\x00"}}),
    ],
)
async def test_refused_value_is_422(
    client, sample_node, sample_task, method, path, kwargs
):
    url = path.format(node=sample_node.id, task=sample_task.id)
    resp = await client.request(method, url, **kwargs)
    assert resp.status_code == 422
    assert isinstance(resp.json()["detail"], str)


async def test_log_names_the_column_not_the_value(client, sample_node, caplog):
    with caplog.at_level(logging.WARNING, logger="bouwmeester.core.app"):
        await client.put(
            f"/api/nodes/{sample_node.id}",
            json={"title": None, "description": "geheime tekst"},
        )
    line = next(m for m in caplog.messages if m.startswith("Database refused"))
    assert "'column_name': 'title'" in line
    assert "'table_name': 'corpus_node'" in line
    assert "geheime tekst" not in line
