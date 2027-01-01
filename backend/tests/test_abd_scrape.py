"""Tests voor de benoemingen van de Algemene Bestuursdienst.

De namen zijn verzonnen; de vorm van de koppen is die van de site.
"""

from __future__ import annotations

import uuid
from datetime import date

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.services.abd_scrape import (
    AbdFeed,
    Benoeming,
    _Organisaties,
    apply_benoemingen,
    lijkt_benoeming,
    parse_bericht,
    parse_ingangsdatum,
    parse_kop,
    parse_sitemap,
)
from bouwmeester.services.syncs.base import SyncOutcome


@pytest.mark.parametrize(
    ("kop", "verwacht"),
    [
        (
            "Kim de Test directeur-generaal Migratie bij JenV",
            ("Kim de Test", "directeur-generaal Migratie", ("JenV",)),
        ),
        # De dienst is preciezer dan het ministerie erboven.
        (
            "Kim Test directeur ICT bij Dienst Uitvoering Onderwijs bij OCW",
            ("Kim Test", "directeur ICT", ("Dienst Uitvoering Onderwijs", "OCW")),
        ),
        (
            "Kim Test directeur Leren bij de Dienst Uitvoering Onderwijs, OCW",
            ("Kim Test", "directeur Leren", ("Dienst Uitvoering Onderwijs", "OCW")),
        ),
        # "proces" hoort bij de functie en niet bij de naam.
        (
            "Kim van Test procesdirecteur Toezicht bij de Douane",
            ("Kim van Test", "procesdirecteur Toezicht", ("Douane",)),
        ),
        (
            "Kim Test-Naam algemeen directeur Mens & Organisatie bij Financiën",
            (
                "Kim Test-Naam",
                "algemeen directeur Mens & Organisatie",
                ("Financiën",),
            ),
        ),
        (
            "Kim Test kwartiermaker/directeur Screening bij Justis",
            ("Kim Test", "kwartiermaker/directeur Screening", ("Justis",)),
        ),
        (
            "Kim Test directeur bij de Politie met in portefeuille Strategie, Inkoop",
            ("Kim Test", "directeur", ("Politie",)),
        ),
    ],
)
def test_parse_kop(kop, verwacht):
    assert parse_kop(kop) == verwacht


@pytest.mark.parametrize(
    "kop",
    [
        "Kim Test vertrekt bij Financiën",
        "Benoeming Kim Test secretaris-generaal en twee directeuren bij BZK",
        "Benoemingen kwartiermakers, beoogd procesdirecteuren, bij DG Douane",
        "Overheden brengen samen de praktijk in beeld",
    ],
)
def test_ander_nieuws_is_geen_benoeming(kop):
    assert parse_kop(kop) is None
    assert not lijkt_benoeming(kop)


def test_benoeming_zonder_organisatie_wordt_geteld():
    kop = "Kim Test voorzitter Huurcommissie"
    assert parse_kop(kop) is None
    assert lijkt_benoeming(kop)


@pytest.mark.parametrize(
    ("tekst", "verwacht"),
    [
        ("Kim wordt per 1 februari 2027 directeur.", date(2027, 2, 1)),
        ("Kim is met ingang van 12 mei 2026 benoemd.", date(2026, 5, 12)),
        ("Kim start op 1 januari 2027.", date(2027, 1, 1)),
        ("De benoeming gaat in op 1 december 2026.", date(2026, 12, 1)),
        ("Kim begint vanaf half februari.", None),
        ("Per 31 februari 2027.", None),
    ],
)
def test_parse_ingangsdatum(tekst, verwacht):
    assert parse_ingangsdatum(tekst) == verwacht


def test_parse_bericht_en_sitemap():
    page = (
        "<html><body><div><h1>Kim Test\n directeur  bij BZK</h1></div>"
        "<main><p> </p><p>Kim start <b>per 1 mei 2026</b>.</p></main></body></html>"
    )
    assert parse_bericht(page) == (
        "Kim Test directeur bij BZK",
        "Kim start per 1 mei 2026.",
    )
    assert parse_bericht("") == ("", "")
    basis = "https://www.algemenebestuursdienst.nl/actueel"
    assert parse_sitemap(
        f"<loc>{basis}/nieuws/2026/05/01/kim-test</loc>"
        f"<loc>{basis}/magazines/2026/05/01/anders</loc>"
        f"<loc>{basis}/nieuws/2026/13/01/geen-datum</loc>"
    ) == {f"{basis}/nieuws/2026/05/01/kim-test": date(2026, 5, 1)}


def _eenheid(naam, type_="ministerie", *, tooi=True, afkorting=None):
    return OrganisatieEenheid(
        id=uuid.uuid4(),
        naam=naam,
        type=type_,
        bron="tooi" if tooi else "handmatig",
        afkorting=afkorting,
        tooi_uri=f"https://identifier.overheid.nl/{uuid.uuid4()}" if tooi else None,
    )


def test_zoek_organisatie():
    jenv = _eenheid("ministerie van Justitie en Veiligheid")
    dienst = _eenheid("Dienst Voorbeeld (DVB)", "agentschap", afkorting="DVB")
    zoek = _Organisaties([jenv, dienst]).zoek
    assert zoek("JenV") is jenv
    assert zoek("ministerie van Justitie en Veiligheid") is jenv
    assert zoek("DVB") is dienst
    assert zoek("Dienst Voorbeeld") is dienst
    # Geen eigen rij: dan het ministerie erboven.
    assert zoek("NCTV") is jenv
    assert zoek("Bestaat Niet") is None
    # Een deel van een woord is geen treffer.
    assert zoek("Voorbee") is None


def test_zoek_kiest_niet_tussen_twee_gelijke():
    een, twee = (_eenheid("Bureau Zelfde", "overig", tooi=False) for _ in range(2))
    assert _Organisaties([een, twee]).zoek("Bureau Zelfde") is None


@pytest.fixture
async def ministeries(db_session: AsyncSession):
    """Twee organisaties met een naam die nergens anders voorkomt."""
    een, twee = (
        _eenheid(f"Autoriteit {uuid.uuid4().hex[:10]}", "zbo") for _ in range(2)
    )
    db_session.add_all([een, twee])
    await db_session.flush()
    return een, twee


NAAM = "Kim Testbenoeming"


async def _sync(
    db: AsyncSession, *benoemingen: tuple[str, OrganisatieEenheid, date]
) -> SyncOutcome:
    lijst = [
        Benoeming(NAAM, functie, (eenheid.naam,), ingang)
        for functie, eenheid, ingang in benoemingen
    ]
    return await apply_benoemingen(
        db, AbdFeed(lijst, berichten=len(lijst)), uuid.uuid4()
    )


async def _functies(db: AsyncSession) -> list[tuple[str, date, date | None]]:
    rijen = (
        await db.execute(
            select(PersonOrganisatieEenheid)
            .join(Person, Person.id == PersonOrganisatieEenheid.person_id)
            .where(Person.naam == NAAM)
            .order_by(PersonOrganisatieEenheid.start_datum)
        )
    ).scalars()
    return [(r.functietitel, r.start_datum, r.eind_datum) for r in rijen]


async def test_benoeming_is_idempotent(db_session, ministeries):
    een, _ = ministeries
    benoeming = ("directeur Test", een, date(2026, 6, 1))
    assert (await _sync(db_session, benoeming)).added == 1
    assert (await _sync(db_session, benoeming)).added == 0
    assert await _functies(db_session) == [("directeur Test", date(2026, 6, 1), None)]


@pytest.mark.parametrize("elders", [False, True])
async def test_nieuwe_functie_volgt_de_oude_op(db_session, ministeries, elders):
    een, twee = ministeries
    eerst = ("directeur Test", een, date(2026, 6, 1))
    daarna = ("directeur-generaal Test", twee if elders else een, date(2026, 9, 1))
    # De volgorde in het nieuws maakt niet uit.
    await _sync(db_session, daarna, eerst)
    verwacht = [
        ("directeur Test", date(2026, 6, 1), date(2026, 9, 1)),
        ("directeur-generaal Test", date(2026, 9, 1), None),
    ]
    assert await _functies(db_session) == verwacht
    await _sync(db_session, eerst, daarna)
    assert await _functies(db_session) == verwacht


async def test_dezelfde_titel_elders_is_een_nieuwe_functie(db_session, ministeries):
    een, twee = ministeries
    await _sync(db_session, ("directeur Communicatie", een, date(2026, 6, 1)))
    await _sync(db_session, ("directeur Communicatie", twee, date(2026, 9, 1)))
    assert len(await _functies(db_session)) == 2


async def test_waarnemen_komt_naast_de_eigen_functie(db_session, ministeries):
    een, twee = ministeries
    await _sync(db_session, ("directeur Test", een, date(2026, 6, 1)))
    await _sync(db_session, ("waarnemend directeur", twee, date(2026, 9, 1)))
    assert [eind for *_, eind in await _functies(db_session)] == [None, None]


async def test_een_oudere_benoeming_heropent_niets(db_session, ministeries):
    een, _ = ministeries
    await _sync(db_session, ("directeur-generaal Test", een, date(2027, 1, 1)))
    await _sync(db_session, ("directeur Test", een, date(2026, 1, 1)))
    assert len(await _functies(db_session)) == 1


async def test_een_naamgenoot_met_account_krijgt_geen_plaatsing(
    db_session, ministeries
):
    """Een plaatsing geeft rechten; een naam in het nieuws mag dat niet doen."""
    een, _ = ministeries
    db_session.add(Person(naam=NAAM, email=f"{uuid.uuid4().hex}@example.com"))
    await db_session.flush()
    outcome = await _sync(db_session, ("directeur Test", een, date(2026, 6, 1)))
    assert outcome.added == 0
    assert "zelf in de app" in outcome.notes[0]
    assert await _functies(db_session) == []


async def test_onbekende_organisatie_staat_in_de_opmerkingen(db_session):
    feed = AbdFeed(
        [Benoeming(NAAM, "directeur", ("Zzz Nergens",), date(2026, 1, 1))], 1
    )
    outcome = await apply_benoemingen(db_session, feed, uuid.uuid4())
    assert outcome.added == 0
    assert "Zzz Nergens" in outcome.notes[0]
