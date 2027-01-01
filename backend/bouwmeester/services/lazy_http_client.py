"""The connection part that the clients of outside APIs share."""

from typing import Any, Self

import httpx


class LazyHttpClient:
    """Makes its httpx client at the first request and closes it at the end.

    Use as ``async with``. A subclass passes what its source needs on top of
    the timeout and the retries, such as ``auth``.
    """

    def __init__(self, base_url: str, **client_options: Any) -> None:
        self.base_url = base_url.rstrip("/")
        self._client_options = client_options
        self._http_client: httpx.AsyncClient | None = None

    def _get_http_client(self) -> httpx.AsyncClient:
        if self._http_client is None:
            self._http_client = httpx.AsyncClient(
                transport=httpx.AsyncHTTPTransport(retries=3),
                timeout=httpx.Timeout(30.0),
                follow_redirects=True,
                **self._client_options,
            )
        return self._http_client

    async def close(self) -> None:
        if self._http_client is not None:
            await self._http_client.aclose()
            self._http_client = None

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.close()
