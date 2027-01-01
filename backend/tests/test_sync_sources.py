"""Tests voor het kabinet, de registers en Wikidata, met verzonnen gegevens."""

from __future__ import annotations

import uuid
from datetime import date

import pytest
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.org_email_domein import OrganisatieEmailDomein
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.services.kabinet_sync import (
    BRON,
    PORTEFEUILLE_MINISTERIE,
    Bewindspersoon,
    apply_kabinet,
    parse_bewindspersonen,
)
from bouwmeester.services.overheidsregister_sync import (
    RegisterOrganisatie,
    apply_register,
    parse_export,
    parse_fte,
)
from bouwmeester.services.rio_sync import apply_rio, parse_rio
from bouwmeester.services.syncs.persons import find_public_person, is_known_user
from bouwmeester.services.wikidata_qid_sync import (
    WikidataFeed,
    apply_wikidata,
    maak_query,
)

# --- Kabinet ----------------------------------------------------------------


def test_parse_bewindspersonen_let_niet_op_de_opmaak():
    pad = "/regering/bewindspersonen"
    page = f"""<html><body><main>
      <a href="{pad}/kim"><h3>Kim  Test</h3><p>Minister van Proefzaken</p></a>
      <a href="{pad}/sam"><span>Staatssecretaris Proeven</span><b>Sam Test</b></a>
      <a href="{pad}/kim"><h3>Kim Test</h3><p>Minister van Proefzaken</p></a>
      <a href="{pad}/alle">Alle bewindspersonen</a>
      <a href="/elders"><p>Ander Mens</p><p>Minister van Iets</p></a>
    </main></body></html>"""
    assert parse_bewindspersonen(page) == [
        Bewindspersoon("Kim Test", "Minister van Proefzaken"),
        Bewindspersoon("Sam Test", "Staatssecretaris Proeven"),
    ]
    assert parse_bewindspersonen("<html><body></body></html>") == []


def test_portefeuilles_de_langste_eerst():
    persoon = Bewindspersoon("X", "Minister voor Wonen, Zorg en Sport, vicepremier")
    assert persoon.portefeuilles == [
        "wonen, zorg en sport, vicepremier",
        "wonen, zorg en sport",
        "wonen",
    ]


@pytest.fixture
async def ministerie(db_session: AsyncSession) -> OrganisatieEenheid:
    await db_session.execute(
        delete(PersonOrganisatieEenheid).where(PersonOrganisatieEenheid.bron == BRON)
    )
    eenheid = OrganisatieEenheid(naam="ministerie van Proefzaken", type="ministerie")
    db_session.add(eenheid)
    await db_session.flush()
    return eenheid


async def _kabinet(db: AsyncSession, *feed: tuple[str, str]):
    return await apply_kabinet(db, [Bewindspersoon(*b) for b in feed], uuid.uuid4())


async def _functies(db: AsyncSession, naam: str) -> list[tuple[str, date | None]]:
    rijen = (
        await db.execute(
            select(PersonOrganisatieEenheid)
            .join(Person, Person.id == PersonOrganisatieEenheid.person_id)
            .where(Person.naam == naam, PersonOrganisatieEenheid.bron == BRON)
            .order_by(PersonOrganisatieEenheid.eind_datum.nulls_last())
        )
    ).scalars()
    return [(r.functietitel, r.eind_datum) for r in rijen]


KIM = ("Kim Proefminister", "Minister van Proefzaken")
SAM = ("Sam Proefminister", "Staatssecretaris van Proefzaken")


async def test_kabinet_erbij_en_eraf(db_session, ministerie):
    assert (await _kabinet(db_session, KIM, SAM)).added == 2
    nogmaals = await _kabinet(db_session, KIM, SAM)
    assert (nogmaals.added, nogmaals.changed, nogmaals.ended) == (0, 0, 0)
    assert (await _kabinet(db_session, KIM)).ended == 1
    assert await _functies(db_session, SAM[0]) == [(SAM[1], date.today())]


async def test_van_staatssecretaris_naar_minister(db_session, ministerie):
    await _kabinet(db_session, SAM)
    outcome = await _kabinet(db_session, (SAM[0], KIM[1]))
    # De functie eindigt, maar niemand verlaat het kabinet.
    assert (outcome.added, outcome.ended) == (1, 0)
    assert await _functies(db_session, SAM[0]) == [
        (SAM[1], date.today()),
        (KIM[1], None),
    ]


async def test_onbekend_ministerie_verandert_niets_aan_iemand(db_session, ministerie):
    await _kabinet(db_session, KIM)
    outcome = await _kabinet(db_session, (KIM[0], "Minister van Xyzzy"))
    assert (outcome.added, outcome.ended) == (0, 0)
    assert KIM[0] in outcome.warnings[0]
    assert await _functies(db_session, KIM[0]) == [(KIM[1], None)]


async def test_een_minister_verhuist_mee_als_het_ministerie_ophoudt(
    db_session, ministerie, monkeypatch
):
    opvolger = OrganisatieEenheid(
        naam=f"ministerie van Opvolger {uuid.uuid4().hex}", type="ministerie"
    )
    db_session.add(opvolger)
    await db_session.flush()
    await _kabinet(db_session, KIM)
    ministerie.geldig_tot = date(2026, 1, 1)
    # Zonder opvolger blijft alles staan en hoort een beheerder het.
    outcome = await _kabinet(db_session, KIM)
    assert ministerie.geldig_tot is not None
    assert (outcome.added, outcome.ended) == (0, 0)
    assert KIM[0] in outcome.warnings[0]

    monkeypatch.setitem(
        PORTEFEUILLE_MINISTERIE,
        ministerie.naam.lower().removeprefix("ministerie van "),
        opvolger.naam.lower().removeprefix("ministerie van "),
    )
    outcome = await _kabinet(db_session, KIM)
    assert (outcome.added, outcome.ended, outcome.warnings) == (1, 0, [])
    assert ministerie.geldig_tot == date(2026, 1, 1)
    waar = await db_session.execute(
        select(PersonOrganisatieEenheid.organisatie_eenheid_id)
        .join(Person, Person.id == PersonOrganisatieEenheid.person_id)
        .where(Person.naam == KIM[0], PersonOrganisatieEenheid.eind_datum.is_(None))
    )
    assert waar.scalars().all() == [opvolger.id]


async def test_een_kamerlid_met_een_langere_naam_is_dezelfde(db_session, ministerie):
    lid = Person(naam="Kim van Xyzzy Proefminister", tk_persoon_id=uuid.uuid4().hex)
    db_session.add(lid)
    await db_session.flush()
    await _kabinet(db_session, KIM)
    assert await _functies(db_session, lid.naam) == [(KIM[1], None)]


@pytest.mark.parametrize("langer", [False, True])
async def test_een_gebruiker_met_die_naam_wordt_geen_minister(
    db_session, ministerie, langer
):
    """Een plaatsing geeft rechten; een naam op een website mag dat niet doen."""
    naam = "Kim van Xyzzy Proefminister" if langer else KIM[0]
    gebruiker = Person(
        naam=naam,
        email=f"{uuid.uuid4().hex}@example.com",
        tk_persoon_id=uuid.uuid4().hex if langer else None,
    )
    db_session.add(gebruiker)
    await db_session.flush()
    await _kabinet(db_session, KIM)
    eigen = await db_session.execute(
        select(PersonOrganisatieEenheid).where(
            PersonOrganisatieEenheid.person_id == gebruiker.id
        )
    )
    assert eigen.first() is None


async def test_find_public_person(db_session):
    naam = f"Kim {uuid.uuid4().hex}"
    assert await find_public_person(db_session, naam) is None
    db_session.add(Person(naam=naam, email=f"{uuid.uuid4().hex}@example.com"))
    db_session.add(gewoon := Person(naam=naam))
    await db_session.flush()
    assert await is_known_user(db_session, naam)
    assert await find_public_person(db_session, naam) is gewoon
    db_session.add(lid := Person(naam=naam, tk_persoon_id=uuid.uuid4().hex))
    await db_session.flush()
    assert await find_public_person(db_session, naam) is lid


# --- De registers van organisaties.overheid.nl ------------------------------

NS = 'xmlns:p="https://organisaties.overheid.nl/static/schema/oo/export/2.6.9"'


@pytest.mark.parametrize(
    ("waarde", "fte"),
    [("1.234,5", 1235), ("12", 12), ("0", None), ("", None), (None, None), ("x", None)],
)
def test_parse_fte(waarde, fte):
    assert parse_fte(waarde) == fte


def test_parse_export():
    content = f"""<?xml version="1.0"?><p:overheidsorganisaties {NS}
      ><p:organisaties>
      <p:organisatie p:resourceIdentifierTOOI="uri:a">
        <p:resourceIdentifiers>
          <p:resourceIdentifier p:naam="OIN">0001</p:resourceIdentifier>
          <p:resourceIdentifier p:naam="KVK-nummer">123</p:resourceIdentifier>
        </p:resourceIdentifiers>
        <p:aantalFte>1.000,0</p:aantalFte>
        <p:contact><p:internetadressen><p:internetadres>
          <p:url>https://a.example</p:url>
        </p:internetadres></p:internetadressen></p:contact>
      </p:organisatie>
      <p:organisatie><p:naam>Zonder TOOI</p:naam></p:organisatie>
      <p:organisatie p:resourceIdentifierTOOI="uri:b">
        <p:contact><p:internetadressen><p:internetadres>
          <p:url>javascript:alert(1)</p:url>
        </p:internetadres></p:internetadressen></p:contact>
      </p:organisatie>
    </p:organisaties></p:overheidsorganisaties>""".encode()
    assert parse_export(content) == [
        RegisterOrganisatie("uri:a", "0001", "123", 1000, "https://a.example"),
        RegisterOrganisatie("uri:b"),
    ]


@pytest.fixture
async def organisatie(db_session: AsyncSession) -> OrganisatieEenheid:
    eenheid = OrganisatieEenheid(
        naam="Proeforganisatie", type="zbo", bron="tooi", tooi_uri="uri:proef"
    )
    db_session.add(eenheid)
    await db_session.flush()
    return eenheid


async def test_register_overschrijft_niet_wat_iemand_invulde(db_session, organisatie):
    organisatie.website = "https://eigen.example"
    feed = [RegisterOrganisatie("uri:proef", "0001", "123", 10, "https://a.example")]
    assert (await apply_register(db_session, feed, uuid.uuid4())).changed == 1
    assert organisatie.website == "https://eigen.example"
    assert (organisatie.oin, organisatie.kvk_nummer) == ("0001", "123")
    assert organisatie.fte_aantal == 10
    assert (await apply_register(db_session, feed, uuid.uuid4())).changed == 0


def test_parse_rio_een_domein_heeft_steeds_dezelfde_eigenaar():
    def organisatie(uri: str) -> str:
        return f"""<p:organisatie p:resourceIdentifierTOOI="{uri}">
          <p:domeinnaamregistraties><p:domeinnaamregistratie>
            <p:naam>Proef.example</p:naam>
          </p:domeinnaamregistratie></p:domeinnaamregistraties></p:organisatie>"""

    for volgorde in (("uri:a", "uri:b"), ("uri:b", "uri:a")):
        xml = "".join(map(organisatie, volgorde))
        content = f"<p:x {NS}><p:organisaties>{xml}</p:organisaties></p:x>".encode()
        assert parse_rio(content) == {"proef.example": "uri:a"}


async def test_rio_laat_handmatige_domeinen_met_rust(db_session, organisatie):
    await db_session.execute(delete(OrganisatieEmailDomein))
    eigen = OrganisatieEmailDomein(
        organisatie_eenheid_id=organisatie.id, domein="eigen.example", bron="handmatig"
    )
    db_session.add(eigen)
    await db_session.flush()

    async def domeinen() -> set[str]:
        return set(
            (await db_session.execute(select(OrganisatieEmailDomein.domein))).scalars()
        )

    feed = {"proef.example": "uri:proef", "wees.example": "uri:onbekend"}
    assert (await apply_rio(db_session, feed, uuid.uuid4())).added == 1
    assert await domeinen() == {"eigen.example", "proef.example"}
    weg = await apply_rio(db_session, {"ander.example": "uri:proef"}, uuid.uuid4())
    assert (weg.added, weg.ended) == (1, 1)
    assert await domeinen() == {"eigen.example", "ander.example"}


# --- Wikidata ---------------------------------------------------------------


def test_een_naam_kan_de_vraag_niet_breken():
    assert r'"Kim \"Xyzzy\" Test"@nl' in maak_query(['Kim "Xyzzy" Test'])


async def test_wikidata_alleen_bij_precies_een_treffer(db_session):
    een, twee = (
        Person(naam=f"Kim {uuid.uuid4().hex}", tk_persoon_id=uuid.uuid4().hex)
        for _ in range(2)
    )
    db_session.add_all([een, twee])
    await db_session.flush()
    qid = f"Q{uuid.uuid4().int % 10**12}"
    feed = WikidataFeed(gevraagd=2, qids={een.naam: {qid}, twee.naam: {"Q1", "Q2"}})
    assert (await apply_wikidata(db_session, feed, uuid.uuid4())).changed == 1
    assert (een.wikidata_qid, twee.wikidata_qid) == (qid, None)
