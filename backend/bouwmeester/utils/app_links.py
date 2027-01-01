"""Addresses of pages in the app, for messages that go out of it."""

from urllib.parse import urlparse
from uuid import UUID

from bouwmeester.core.config import get_settings


def app_url(path: str = "") -> str:
    """The address of *path* (starting with ``/``) in the app."""
    return f"{get_settings().FRONTEND_URL.rstrip('/')}{path}"


def safe_app_url(path: str = "") -> str | None:
    """Like :func:`app_url`, or ``None`` when FRONTEND_URL is no web address.

    A misconfigured FRONTEND_URL then gives no link instead of a strange one.
    """
    url = app_url(path)
    return url if urlparse(url).scheme in ("http", "https") else None


def lead_path(lead_id: UUID | str) -> str:
    return f"/leads?lead={lead_id}"


def task_path(task_id: UUID | str) -> str:
    return f"/tasks?task={task_id}"


def node_path(node_id: UUID | str) -> str:
    return f"/nodes/{node_id}"
