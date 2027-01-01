"""Tests voor de benoemingen van de Algemene Bestuursdienst.

De namen zijn verzonnen; de vorm van de koppen is die van de site.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.services.abd_scrape import (
    AbdFeed,
    Benoeming,
    Vertrek,
    _Organisaties,
    apply_benoemingen,
    herstel_naam,
    lees_bericht,
    parse_bericht,
    parse_ingangsdatum,
    parse_kop,
    parse_sitemap,
    parse_vertrek,
    parse_voorgangers,
)
from bouwmeester.services.syncs.base import SyncOutcome
from bouwmeester.services.vertrek import open_signalen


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
        # Zonder "Benoeming" in de naam, en van meer mensen alleen de eerste.
        (
            "Benoeming Kim Test secretaris-generaal en twee directeuren bij BZK",
            ("Kim Test", "secretaris-generaal", ("BZK",)),
        ),
        (
            "Benoeming Kim Test-Dé als kwartiermaker bij EZK",
            ("Kim Test-Dé", "kwartiermaker", ("EZK",)),
        ),
        (
            "Kim Test – van Dam Centrumhoofd Preventie bij het RIVM",
            ("Kim Test – van Dam", "Centrumhoofd Preventie", ("RIVM",)),
        ),
        # Geen "bij": waar de organisatie begint, blijkt pas uit de namen ervan.
        ("Kim Test voorzitter Huurraad", ("Kim Test", "voorzitter Huurraad", ())),
    ],
)
def test_parse_kop(kop, verwacht):
    assert parse_kop(kop) == verwacht


@pytest.mark.parametrize(
    "kop",
    [
        "Kim Test vertrekt bij Financiën",
        "Kim Test stopt als directeur-generaal bij BZK",
        "Benoemingen kwartiermakers, beoogd procesdirecteuren, bij DG Douane",
        "Overheden brengen samen de praktijk in beeld",
    ],
)
def test_ander_nieuws_is_geen_benoeming(kop):
    assert parse_kop(kop) is None


@pytest.mark.parametrize(
    "kop",
    [
        "Kim van Test verlaat de rijksdienst",
        "Kim van Test vertrekt bij Financiën",
        "Kim van Test stopt als SG BZK",
        "Kim van Test kondigt vertrek aan",
        "Kim van Test voorgedragen als wethouder in Testdam",
        "Kim van Test beoogd staatssecretaris van Infrastructuur",
        "Kim van Test legt functie van inspecteur-generaal neer",
        "Kim van Test draagt haar rol over aan Robin Test",
        "Vertrek Kim van Test bij het ministerie van JenV",
    ],
)
def test_parse_vertrek(kop):
    assert parse_vertrek(kop) == "Kim van Test"


def test_een_benoeming_is_geen_vertrek():
    assert parse_vertrek("Kim Test directeur Vertrek bij JenV") is None
    assert parse_vertrek("Podcast met Kim Test over vertrek") is None


def test_parse_voorgangers():
    assert parse_voorgangers(
        "Robin volgt Kim van Test op, die de directie leidde. Zij is de opvolger van "
        "Sam Test-Dé. Dit volgt uit het beleid op dit punt."
    ) == ["Kim van Test", "Sam Test-Dé"]


@pytest.mark.parametrize(
    ("naam", "verwacht"),
    [
        ("Benoeming Kim Test", "Kim Test"),
        ("Kim Test proces", "Kim Test"),
        ("Kim van Test", None),
        ("Overheden brengen samen", None),
    ],
)
def test_herstel_naam(naam, verwacht):
    assert herstel_naam(naam) == verwacht


@pytest.mark.parametrize(
    ("tekst", "verwacht"),
    [
        ("Kim wordt per 1 februari 2027 directeur.", date(2027, 2, 1)),
        ("Kim is met ingang van 12 mei 2026 benoemd.", date(2026, 5, 12)),
        ("Kim start op 1 januari 2027.", date(2027, 1, 1)),
        ("De benoeming gaat in op 1 december 2026.", date(2026, 12, 1)),
        ("Kim begint vanaf half februari.", date(2027, 2, 15)),
        ("Kim start per 1 december.", date(2026, 12, 1)),
        ("De benoeming gaat half februari 2027 in.", date(2027, 2, 15)),
        ("Op 1 maart 2027 start Kim als directeur.", date(2027, 3, 1)),
        ("De benoeming is voor de periode 1 maart 2027 tot 2030.", date(2027, 3, 1)),
        ("Kim leidde de dienst op 1 mei 2020.", None),
        ("Per 31 februari 2027.", None),
    ],
)
def test_parse_ingangsdatum(tekst, verwacht):
    assert parse_ingangsdatum(tekst, date(2026, 12, 11)) == verwacht


def test_parse_bericht_en_sitemap():
    page = (
        "<html><body><div><h1>Kim Test\n directeur  bij BZK</h1></div>"
        "<main><p> </p><p>Kim start <b>per 1 mei 2026</b>.</p></main></body></html>"
    )
    assert parse_bericht(page) == (
        "Kim Test directeur bij BZK",
        ["Kim start per 1 mei 2026."],
    )
    assert parse_bericht("") == ("", [])
    basis = "https://www.algemenebestuursdienst.nl/actueel"
    assert parse_sitemap(
        f"<loc>{basis}/nieuws/2026/05/01/kim-test</loc>"
        f"<loc>{basis}/magazines/2026/05/01/anders</loc>"
        f"<loc>{basis}/nieuws/2026/13/01/geen-datum</loc>"
    ) == {f"{basis}/nieuws/2026/05/01/kim-test": date(2026, 5, 1)}


def test_lees_bericht():
    dag = date(2026, 12, 11)
    benoeming, weg = lees_bericht(
        "Benoeming Kim Test directeur bij BZK",
        [
            "De overheid beweegt.",
            "De benoeming gaat half februari 2027 in. Kim volgt Robin de Test op.",
        ],
        "https://example.com/1",
        dag,
    )
    assert benoeming.ingangsdatum == date(2027, 2, 15)
    assert [(v.naam, v.per) for v in weg] == [("Robin de Test", date(2027, 2, 15))]

    benoeming, weg = lees_bericht(
        "Robin de Test stopt als SG BZK",
        ["Robin, sinds 1 mei 2020 directeur, vertrekt uiterlijk per 1 februari 2027."],
        "https://example.com/2",
        dag,
    )
    assert benoeming is None
    assert weg[0].per == date(2027, 2, 1)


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


def test_organisatie_zonder_bij():
    dienst = _eenheid("Dienst Voorbeeld (DVB)", "agentschap", afkorting="DVB")
    organisaties = _Organisaties([dienst])

    def van(functie):
        return organisaties.van(Benoeming("Kim Test", functie, (), date(2026, 1, 1)))

    assert van("directeur van de Dienst Voorbeeld") == ("directeur", dienst)
    assert van("plaatsvervangend directeur DVB") == (
        "plaatsvervangend directeur",
        dienst,
    )
    assert van("directeur Voorbeelden") is None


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


async def _persoon(db: AsyncSession, naam: str, eenheid, **plaatsing) -> Person:
    persoon = Person(naam=naam, bron="abd_scrape")
    db.add(persoon)
    await db.flush()
    db.add(
        PersonOrganisatieEenheid(
            person_id=persoon.id,
            organisatie_eenheid_id=eenheid.id,
            bron="abd_scrape",
            **plaatsing,
        )
    )
    await db.flush()
    return persoon


async def test_een_functie_begint_pas_op_de_dag_zelf(db_session, ministeries):
    een, twee = ministeries
    straks = date.today() + timedelta(days=40)
    await _sync(db_session, ("directeur Test", een, date(2026, 6, 1)))
    await _sync(db_session, ("directeur-generaal Test", twee, straks))
    assert await _functies(db_session) == [("directeur Test", date(2026, 6, 1), None)]


async def test_een_te_vroege_plaatsing_gaat_terug(db_session, ministeries):
    """Zo stond het er tot januari 2027: de oude functie al af, de nieuwe al open."""
    een, twee = ministeries
    straks = date.today() + timedelta(days=40)
    persoon = await _persoon(
        db_session,
        NAAM,
        een,
        functietitel="directeur Test",
        start_datum=date(2026, 6, 1),
        eind_datum=straks,
    )
    db_session.add(
        PersonOrganisatieEenheid(
            person_id=persoon.id,
            organisatie_eenheid_id=twee.id,
            bron="abd_scrape",
            functietitel="directeur-generaal Test",
            start_datum=straks,
        )
    )
    await db_session.flush()
    await _sync(db_session, ("directeur-generaal Test", twee, straks))
    assert await _functies(db_session) == [("directeur Test", date(2026, 6, 1), None)]


@pytest.mark.parametrize("bestaat", [False, True])
async def test_verkeerde_naam_wordt_hersteld(db_session, ministeries, bestaat):
    een, twee = ministeries
    begin = date(2026, 6, 1)
    fout = await _persoon(
        db_session,
        f"Benoeming {NAAM}",
        een,
        functietitel="directeur",
        start_datum=begin,
    )
    if bestaat:
        await _persoon(
            db_session, NAAM, twee, functietitel="lid", start_datum=date(2026, 1, 1)
        )
    await _sync(db_session)
    namen = (
        await db_session.scalars(select(Person.naam).where(Person.naam.endswith(NAAM)))
    ).all()
    assert namen == [NAAM]
    assert ("directeur", begin, None) in await _functies(db_session)
    assert (await db_session.get(Person, fout.id, populate_existing=True) is None) is (
        bestaat
    )


async def test_vertrek_beeindigt_de_plaatsing_van_de_sync(db_session, ministeries):
    een, _ = ministeries
    await _sync(db_session, ("directeur Test", een, date(2026, 6, 1)))

    async def nieuws(kop, per):
        vertrek = Vertrek(
            NAAM, kop, f"https://example.com/{kop}", date(2026, 9, 1), per
        )
        return await apply_benoemingen(
            db_session, AbdFeed([], 1, vertrokken=[vertrek]), uuid.uuid4()
        )

    # Nog niet zover, niet zeker, of zonder datum: de plaatsing blijft.
    await nieuws("vertrekt", date.today() + timedelta(days=5))
    await nieuws("voorgedragen als wethouder", date(2026, 10, 1))
    await nieuws("kondigt vertrek aan", None)
    assert [eind for *_, eind in await _functies(db_session)] == [None]

    assert (await nieuws("stopt", date(2026, 10, 1))).ended == 1
    assert [eind for *_, eind in await _functies(db_session)] == [date(2026, 10, 1)]


async def test_onbekende_organisatie_staat_in_de_opmerkingen(db_session):
    feed = AbdFeed(
        [Benoeming(NAAM, "directeur", ("Zzz Nergens",), date(2026, 1, 1))], 1
    )
    outcome = await apply_benoemingen(db_session, feed, uuid.uuid4())
    assert outcome.added == 0
    assert "Zzz Nergens" in outcome.notes[0]


async def _ministerie_met_dg(db: AsyncSession) -> tuple[OrganisatieEenheid, ...]:
    ministerie = _eenheid(f"Autoriteit {uuid.uuid4().hex[:10]}")
    dg = _eenheid("Directoraat-generaal Proeven", "directoraat_generaal", tooi=False)
    dg.parent_id = ministerie.id
    # Dezelfde naam onder een ander ministerie telt niet mee.
    ander = _eenheid("DG Proeven", "directoraat_generaal", tooi=False)
    db.add_all([ministerie, ander])
    await db.flush()
    db.add(dg)
    await db.flush()
    return ministerie, dg


async def _waar(db: AsyncSession) -> list[uuid.UUID]:
    return list(
        await db.scalars(
            select(PersonOrganisatieEenheid.organisatie_eenheid_id)
            .join(Person, Person.id == PersonOrganisatieEenheid.person_id)
            .where(Person.naam == NAAM)
        )
    )


@pytest.mark.parametrize(
    ("functie", "bij_dg"),
    [
        ("directeur-generaal Proeven", True),
        ("waarnemend directeur-generaal Proeven", True),
        # Een directie met die naam is er niet, en deze leidt het dg niet.
        ("directeur Proeven", False),
        ("plaatsvervangend directeur-generaal Proeven", False),
        ("secretaris-generaal", False),
    ],
)
async def test_een_dg_hangt_onder_het_eigen_dg(db_session, functie, bij_dg):
    ministerie, dg = await _ministerie_met_dg(db_session)
    await _sync(db_session, (functie, ministerie, date(2026, 6, 1)))
    assert await _waar(db_session) == [dg.id if bij_dg else ministerie.id]


async def test_een_dg_verhuist_als_het_onderdeel_er_later_is(db_session):
    ministerie, dg = await _ministerie_met_dg(db_session)
    await _persoon(
        db_session,
        NAAM,
        ministerie,
        functietitel="directeur-generaal Proeven",
        start_datum=date(2026, 6, 1),
    )
    benoeming = ("directeur-generaal Proeven", ministerie, date(2026, 6, 1))
    eerste = await _sync(db_session, benoeming)
    assert (eerste.added, eerste.changed) == (0, 1)
    assert await _waar(db_session) == [dg.id]
    tweede = await _sync(db_session, benoeming)
    assert (tweede.added, tweede.changed) == (0, 0)


async def test_wie_net_begint_is_niet_vertrokken(db_session):
    """Een dienst die er later bij kwam en niet onder haar ministerie hangt."""
    ministerie, _ = await _ministerie_met_dg(db_session)
    dienst = _eenheid(f"Dienst {uuid.uuid4().hex[:10]}", "zbo")
    db_session.add(dienst)
    await db_session.flush()
    begin = date(2026, 12, 1)
    await _persoon(
        db_session, NAAM, ministerie, functietitel="directeur Test", start_datum=begin
    )
    uitkomst = await _sync(db_session, ("directeur Test", dienst, begin))
    assert (uitkomst.added, uitkomst.changed, uitkomst.ended) == (0, 1, 0)
    assert await _waar(db_session) == [dienst.id]
    assert await open_signalen(db_session) == []


async def test_met_de_hand_verhangen_is_ook_niet_vertrokken(db_session, ministeries):
    """Iemand hing de plaatsing van de sync onder een eigen eenheid."""
    dienst, elders = ministeries
    begin = date(2026, 12, 1)
    await _persoon(
        db_session, NAAM, elders, functietitel="directeur Test", start_datum=begin
    )
    await _sync(db_session, ("directeur Test", dienst, begin))
    assert await _waar(db_session) == [elders.id]
    assert await open_signalen(db_session) == []
