"""Fetching for the syncs: patient with a hiccup, honest about a failure."""

from __future__ import annotations

import asyncio
import logging

import httpx

log = logging.getLogger(__name__)

_TRIES = 3
_WAIT_SECONDS = 2.0
_PASSING = frozenset({429, 500, 502, 503, 504})


def http_client(**kwargs) -> httpx.AsyncClient:
    kwargs.setdefault("timeout", 60.0)
    kwargs.setdefault("follow_redirects", True)
    return httpx.AsyncClient(**kwargs)


async def request(
    client: httpx.AsyncClient,
    url: str,
    *,
    method: str = "GET",
    allow_missing: bool = False,
    **kwargs,
) -> httpx.Response:
    """Ask for *url*, again when it was a passing fault.

    Raises for every other answer than success.  With ``allow_missing`` a 404
    comes back to the caller, for whom it is an answer.
    """
    for attempt in range(1, _TRIES + 1):
        try:
            response = await client.request(method, url, **kwargs)
        except httpx.TransportError as exc:
            if attempt == _TRIES:
                raise
            log.info("Poging %d voor %s mislukt: %r", attempt, url, exc)
        else:
            if response.status_code not in _PASSING or attempt == _TRIES:
                if allow_missing and response.status_code == 404:
                    return response
                response.raise_for_status()
                return response
            log.info("Poging %d voor %s gaf %d", attempt, url, response.status_code)
        await asyncio.sleep(_WAIT_SECONDS * attempt)
    raise AssertionError("unreachable")


async def get_text(client: httpx.AsyncClient, url: str, **kwargs) -> str:
    return (await request(client, url, **kwargs)).text
