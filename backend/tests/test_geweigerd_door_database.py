"""A value Postgres refuses is a fault in the request, not a 500."""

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
