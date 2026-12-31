"""The Kamer-API client copes with rows that miss a field."""

import httpx

from bouwmeester.services.tk_api_client import TweedeKamerClient


async def test_toezegging_without_text_does_not_stop_the_batch():
    rows = [
        {"Id": "a", "Nummer": "TZ1", "Tekst": None},
        {"Id": "b", "Nummer": "TZ2", "Tekst": "Komt terug op de uitvoering"},
    ]
    client = TweedeKamerClient()
    client._http_client = httpx.AsyncClient(
        transport=httpx.MockTransport(
            lambda _: httpx.Response(200, json={"value": rows})
        )
    )
    async with client:
        result = await client.fetch_toezeggingen()
    assert [t.tekst for t in result] == ["", "Komt terug op de uitvoering"]
