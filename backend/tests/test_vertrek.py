"""Signalen over mensen die volgens een openbare bron weg zijn."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from sqlalchemy import select

from bouwmeester.models.notification import Notification
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.role import PersonRole
from bouwmeester.services.kabinet_sync import Bewindspersoon, _oud_bewindspersonen
from bouwmeester.services.syncs.base import SyncOutcome
from bouwmeester.services.vertrek import (
    VertrekSignaal,
    naam_kern,
    open_signalen,
    signaleer_vertrek,
)

PER = date(2026, 10, 1)


@pytest.fixture
async def leider(db_session):
    """Iemand die met de hand is ingevoerd, met een account en de leiding."""
    ministerie = OrganisatieEenheid(naam=f"Min {uuid.uuid4().hex}", type="ministerie")
    db_session.add(ministerie)
    await db_session.flush()
    directie = OrganisatieEenheid(
        naam=f"Dir {uuid.uuid4().hex}", type="directie", parent_id=ministerie.id
    )
    persoon = Person(
        naam=f"Kim van Dam-T{uuid.uuid4().hex}", email=f"{uuid.uuid4().hex}@example.com"
    )
    db_session.add_all([directie, persoon])
    await db_session.flush()
    plaatsing = PersonOrganisatieEenheid(
        person_id=persoon.id,
        organisatie_eenheid_id=directie.id,
        start_datum=date(2026, 1, 1),
    )
    rol = PersonRole(
        person_id=persoon.id,
        role_id="unit_manager",
        organisatie_eenheid_id=directie.id,
        start_datum=date(2026, 1, 1),
    )
    db_session.add_all([plaatsing, rol])
    await db_session.flush()
    return persoon, plaatsing, rol, ministerie, directie


def _signaal(persoon, **velden) -> VertrekSignaal:
    return VertrekSignaal(
        **{
            # Het nieuws noemt iemand vaak zonder de naam van een partner.
            "naam": f"Kim {persoon.naam.rpartition('-')[2]}",
            "kop": "Kim stopt",
            "url": "https://example.com/bericht",
            "gepubliceerd": date(2026, 9, 1),
            "per": PER,
        }
        | velden
    )


async def _meld(db, *signalen) -> list[uuid.UUID]:
    await signaleer_vertrek(db, "abd_scrape", list(signalen), SyncOutcome())
    return [s.id for s, *_ in await open_signalen(db)]


def test_naam_kern():
    assert naam_kern("Kim Test") == naam_kern("Kim van Dam - Tést")
    assert naam_kern("Kim Test") != naam_kern("Robin Test")


async def test_een_signaal_wijzigt_niets_en_komt_een_keer(db_session, leider):
    persoon, plaatsing, rol, *_ = leider
    eerst = await _meld(db_session, _signaal(persoon))
    assert len(eerst) == 1
    assert await _meld(db_session, _signaal(persoon)) == eerst
    # Nieuw bericht over dezelfde: hetzelfde signaal.
    assert await _meld(db_session, _signaal(persoon, url="https://x.nl/2")) == eerst
    assert plaatsing.eind_datum is None
    assert rol.eind_datum is None


async def test_twee_bronnen_geven_een_melding(db_session, leider):
    persoon, plaatsing, *_ = leider
    ander = Person(naam=f"Robin T{uuid.uuid4().hex}")
    db_session.add(ander)
    await db_session.flush()
    db_session.add_all(
        [
            PersonRole(
                person_id=persoon.id,
                role_id="super_admin",
                start_datum=date(2026, 1, 1),
            ),
            PersonOrganisatieEenheid(
                person_id=ander.id,
                organisatie_eenheid_id=plaatsing.organisatie_eenheid_id,
                start_datum=date(2026, 1, 1),
            ),
        ]
    )
    await db_session.flush()

    async def meldingen() -> list[Notification]:
        stmt = select(Notification).where(
            Notification.person_id == persoon.id, Notification.type == "people_left"
        )
        return list(await db_session.scalars(stmt))

    await _meld(db_session, _signaal(persoon))
    (melding,) = await meldingen()
    assert melding.title == "1 persoon is waarschijnlijk vertrokken"
    assert "staat deze persoon nog" in melding.message

    # Ook als de eerste al gelezen is, komt er geen tweede naast.
    melding.is_read = True
    await _meld(db_session, _signaal(ander, naam=ander.naam))
    assert await meldingen() == [melding]
    assert melding.title == "2 mensen zijn waarschijnlijk vertrokken"
    assert not melding.is_read

    # Zonder iets nieuws blijft hij zoals hij is.
    melding.is_read = True
    await _meld(db_session, _signaal(ander, naam=ander.naam))
    assert melding.is_read

    # Weken later is het een nieuwe melding.
    melding.created_at = datetime.now(UTC) - timedelta(days=20)
    derde = Person(naam=f"Sam T{uuid.uuid4().hex}")
    db_session.add(derde)
    await db_session.flush()
    db_session.add(
        PersonOrganisatieEenheid(
            person_id=derde.id,
            organisatie_eenheid_id=plaatsing.organisatie_eenheid_id,
            start_datum=date(2026, 1, 1),
        )
    )
    await db_session.flush()
    await _meld(db_session, _signaal(derde, naam=derde.naam))
    assert len(await meldingen()) == 2


async def test_wie_al_op_de_nieuwe_plek_staat_is_niet_weg(db_session, leider):
    persoon, *_, ministerie, _directie = leider
    later = date(2026, 9, 2)
    nieuw = _signaal(persoon, gepubliceerd=later, nieuwe_eenheid_id=ministerie.id)
    # Ook niet als een ouder bericht het vertrek meldt.
    assert await _meld(db_session, _signaal(persoon), nieuw) == []
    elders = _signaal(persoon, gepubliceerd=later, nieuwe_eenheid_id=uuid.uuid4())
    assert len(await _meld(db_session, elders)) == 1


async def test_bevestigen(client, db_session, leider):
    persoon, plaatsing, rol, *_, directie = leider
    (signaal_id,) = await _meld(db_session, _signaal(persoon))
    (regel,) = (await client.get("/api/admin/vertrek")).json()
    assert regel["naam"] == persoon.naam
    assert regel["per"] == PER.isoformat()
    assert [p["eenheid_naam"] for p in regel["plaatsingen"]] == [directie.naam]
    assert [p["eenheid_naam"] for p in regel["leidt"]] == [directie.naam]
    assert (await client.get("/api/admin/sync/status")).json()["open_vertrek"] == 1

    pad = f"/api/admin/vertrek/{signaal_id}/bevestig"
    morgen = (date.today() + timedelta(days=1)).isoformat()
    assert (await client.post(pad, json={"per": morgen})).status_code == 400
    assert plaatsing.eind_datum is None

    assert (await client.post(pad, json={"per": PER.isoformat()})).status_code == 204
    assert plaatsing.eind_datum == PER
    assert rol.eind_datum == PER - timedelta(days=1)
    assert (await client.get("/api/admin/vertrek")).json() == []
    assert (await client.post(pad, json={"per": PER.isoformat()})).status_code == 404


async def test_afwijzen_komt_niet_terug(client, db_session, leider):
    persoon, plaatsing, *_ = leider
    (signaal_id,) = await _meld(db_session, _signaal(persoon))
    resp = await client.post(f"/api/admin/vertrek/{signaal_id}/wijs-af")
    assert resp.status_code == 204
    assert plaatsing.eind_datum is None
    assert await _meld(db_session, _signaal(persoon)) == []


@pytest.mark.parametrize(
    ("functie", "verwacht"),
    [
        ("staatssecretaris", True),
        ("minister_president", True),
        ("ministerieel_adviseur", False),
        ("directeur", False),
    ],
)
async def test_oud_bewindspersoon(db_session, leider, functie, verwacht):
    persoon, *_ = leider
    persoon.functie = functie
    await db_session.flush()

    async def gemeld(feed):
        return persoon.naam in {
            s.naam for s in await _oud_bewindspersonen(db_session, feed)
        }

    assert await gemeld([]) is verwacht
    zittend = [Bewindspersoon(persoon.naam, "minister van Test")]
    assert await gemeld(zittend) is False


async def test_functie_uit_de_bron_staat_in_de_lijst(client, db_session, leider):
    persoon, plaatsing, *_, directie = leider
    plaatsing.functietitel = "directeur Test"
    await db_session.flush()
    (regel,) = (await client.get(f"/api/organisatie/{directie.id}/personen")).json()
    assert regel["functietitel"] == "directeur Test"
    boom = (
        await client.get(
            f"/api/organisatie/{directie.id}/personen", params={"recursive": True}
        )
    ).json()
    assert boom["personen"][0]["functietitel"] == "directeur Test"
    assert (
        await db_session.scalars(select(Person.functie).where(Person.id == persoon.id))
    ).one() is None
