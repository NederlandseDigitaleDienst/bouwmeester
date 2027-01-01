"""Het Wikidata-nummer (Q-id) bij politici.

Alleen bij mensen die uit een openbare bron komen: Kamerleden en bewindspersonen.
We vragen Wikidata naar Nederlandse politici met precies die namen. Zijn er twee
met dezelfde naam, dan kiezen we niet. Wat er al staat, blijft staan.

Wikidata is CC0.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import dataclass, field

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.person import Person
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.syncs.base import SyncOutcome
from bouwmeester.services.syncs.http import http_client, request

SPARQL_URL = "https://query.wikidata.org/sparql"
# Wikidata weigert verzoeken zonder naam van het programma.
_HEADERS = {
    "Accept": "application/sparql-results+json",
    "User-Agent": "overheid-sync/1.0 (httpx)",
}
_NAMEN_PER_VRAAG = 100

# Beroep politicus, nationaliteit Nederlands (land of koninkrijk).
_QUERY = """
SELECT ?naam ?persoon WHERE {
  VALUES ?naam { %s }
  ?persoon rdfs:label ?naam ;
           wdt:P106 wd:Q82955 ;
           wdt:P27 ?land .
  VALUES ?land { wd:Q55 wd:Q29999 }
}
"""


@dataclass
class WikidataFeed:
    gevraagd: int = 0
    qids: dict[str, set[str]] = field(default_factory=dict)


def _zonder_qid():
    return (
        Person.wikidata_qid.is_(None),
        or_(
            Person.tk_persoon_id.is_not(None),
            Person.bron.in_(("tk_odata", "kabinet_yaml")),
        ),
    )


def maak_query(namen: list[str]) -> str:
    # JSON ontsnapt aanhalingstekens en backslashes net zoals SPARQL.
    return _QUERY % " ".join(
        f"{json.dumps(naam, ensure_ascii=False)}@nl" for naam in namen
    )


async def fetch_wikidata(session: AsyncSession) -> WikidataFeed:
    namen = sorted(
        set(
            (await session.execute(select(Person.naam).where(*_zonder_qid()))).scalars()
        )
    )
    feed = WikidataFeed(gevraagd=len(namen))
    async with http_client(headers=_HEADERS, timeout=90.0) as client:
        for begin in range(0, len(namen), _NAMEN_PER_VRAAG):
            antwoord = await request(
                client,
                SPARQL_URL,
                method="POST",
                data={"query": maak_query(namen[begin : begin + _NAMEN_PER_VRAAG])},
            )
            for rij in antwoord.json()["results"]["bindings"]:
                feed.qids.setdefault(rij["naam"]["value"], set()).add(
                    rij["persoon"]["value"].rpartition("/")[2]
                )
    return feed


async def apply_wikidata(
    session: AsyncSession, feed: WikidataFeed, sync_run_id: uuid.UUID
) -> SyncOutcome:
    outcome = SyncOutcome()
    personen: dict[str, list[Person]] = {}
    for persoon in (
        await session.execute(select(Person).where(*_zonder_qid()))
    ).scalars():
        personen.setdefault(persoon.naam, []).append(persoon)

    dubbel = 0
    for naam, qids in feed.qids.items():
        kandidaten = personen.get(naam, [])
        if len(qids) != 1 or len(kandidaten) != 1:
            dubbel += bool(kandidaten)
            continue
        kandidaten[0].wikidata_qid = next(iter(qids))
        outcome.changed += 1
        session.add(
            TooiSyncLog(
                sync_run_id=sync_run_id,
                bron="wikidata",
                action="enrich",
                person_id=kandidaten[0].id,
                after={"wikidata_qid": kandidaten[0].wikidata_qid},
            )
        )
    if dubbel:
        outcome.notes.append(
            f"{dubbel} namen komen vaker voor; daarvoor kiest de sync niet."
        )
    if zonder := feed.gevraagd - len(feed.qids):
        outcome.notes.append(f"{zonder} politici staan niet op Wikidata.")
    return outcome
