"""Tests voor de organogrammen van rijksoverheid.nl, met verzonnen onderdelen."""

from __future__ import annotations

import asyncio
import uuid
from datetime import date

import httpx
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.text import normalize_org_name
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.repositories.organisatie_eenheid import OrganisatieEenheidRepository
from bouwmeester.schema.organisatie_eenheid import OrganisatieEenheidUpdate
from bouwmeester.services.organogram_scrape import (
    BRON,
    Onderdeel,
    OrganogramFeed,
    _fetch_ministerie,
    _GeenOrganogramError,
    _slugs,
    apply_organogram,
    onderdeel_naam,
    onderdeel_type,
    parse_directies,
    parse_index,
    parse_opsomming,
)
from bouwmeester.services.syncs.base import SyncOutcome
from bouwmeester.services.syncs.names import naam_sleutel

DG = "directoraat_generaal"


def test_normalize_org_name_stript_dg_prefix():
    assert normalize_org_name("DG Digitalisering en Overheidsorganisatie") == (
        normalize_org_name("Digitalisering en Overheidsorganisatie")
    )
    assert normalize_org_name("Ministerie van Financiën") == "financiën"
    assert normalize_org_name("  Agentschap   Telecom ") == "telecom"
    # Slechts één prefix wordt gestript (geen herhaalde pass)
    assert normalize_org_name("DG DG Test") == "dg test"


@pytest.mark.parametrize(
    "schrijfwijze",
    [
        "DG Test en Regio's",
        "Directoraat-generaal Test en Regio’s (DGTR)",
        "Directoraat-generaal (DG) Test & Regio's",
        "directeur-generaal Test en Regio’s",
        "de directie Test en  Regio's",
    ],
)
def test_naam_sleutel_herkent_schrijfwijzen(schrijfwijze):
    assert naam_sleutel(schrijfwijze) == "test en regios"


def test_parse_index():
    pad = "/ministeries/ministerie-van-test/organisatie/organogram"
    page = f"""<html><body><nav><a href="{pad}/menu">Menu</a></nav><main>
      <a href="{pad}/dg-a"><i></i><div><span>DG\n A</span></div></a>
      <a href="{pad}/dg-a#kop">directoraat-generaal A</a>
      <a href="https://www.rijksoverheid.nl{pad}/dg-b">DG B</a>
      <a href="/ministeries/ministerie-van-test/contact">Contact</a>
    </main></body></html>"""
    assert parse_index(page) == [("DG A", f"{pad}/dg-a"), ("DG B", f"{pad}/dg-b")]
    assert parse_index("") == []


def test_directies_als_kopjes():
    page = """<html><body><main>
      <h2>Inhoudsopgave</h2><h2>Directeur-generaal A</h2><h2>REGIODIRECTIES:</h2>
      <h2>De directie Wonen\u200b</h2><h2>Directie  Bouwen (B&amp;O)</h2>
      <h2>Constitutionele Zaken</h2><h2>Contact</h2><h2>Directie A</h2>
    </main><footer><h2>Service</h2></footer></body></html>"""
    assert parse_directies(page, "DG A", DG) == (
        "Directie Wonen",
        "Directie Bouwen (B&O)",
        "Constitutionele Zaken",
    )
    # Bij een dienst telt alleen wat zichzelf een directie noemt.
    assert parse_directies(page, "Dienst B", "agentschap") == (
        "Directie Wonen",
        "Directie Bouwen (B&O)",
        "Directie A",
    )


def test_directies_als_lijstje():
    page = """<html><body><main>
      <h2>Directies en programma’s</h2><p>Dit zijn ze:</p>
      <ul><li>Energie</li><li>Klimaat (K)</li></ul>
      <p>Van een ander ministerie:</p><ul><li>Juridische Zaken</li></ul>
      <h2>Directoraten-generaal</h2><ul><li>B</li></ul>
    </main></body></html>"""
    assert parse_directies(page, "Ambtelijke leiding", "cluster") == (
        "Energie",
        "Klimaat (K)",
    )


def test_directies_na_een_inleidende_zin():
    page = """<html><body><main>
      <p>Het cluster omvat de volgende onderdelen:</p>
      <ul><li>Directie Mens</li><li>Directie Middelen</li></ul>
      <p>Het cluster maakt beleid op het gebied van:</p><ul><li>wegen</li></ul>
    </main></body></html>"""
    assert parse_directies(page, "SG-cluster", "cluster") == (
        "Directie Mens",
        "Directie Middelen",
    )
    assert parse_directies(page, "Directie Bedrijf", "directie") == ()


def test_directies_onder_de_secretaris_generaal():
    page = """<html><body><main><p>Onder de SG vallen de directies:</p>
      <ul><li>Kennis;</li></ul></main></body></html>"""
    assert parse_directies(page, "Secretaris-generaal (SG)", "cluster") == ("Kennis",)


def test_opsomming_van_onderdelen():
    page = """<html><body><main><p>Dit zijn ze:</p>
      <ul><li><a href="/a">Inspectie Vloot</a></li><li>Vloot;</li><li>Leger.</li>
      <li>Inspecteur-generaal der Vloot</li></ul>
      <ul><li>Documenten</li></ul></main></body></html>"""
    assert parse_opsomming(page) == [
        Onderdeel("Inspectie Vloot", "agentschap"),
        Onderdeel("Vloot", "dienst"),
        Onderdeel("Leger", "dienst"),
        Onderdeel("Inspecteur-generaal der Vloot", "dienst"),
    ]
    assert parse_opsomming("") == []


async def _haal(paginas: dict[str, str]) -> list[Onderdeel] | None:
    def antwoord(request: httpx.Request) -> httpx.Response:
        pagina = paginas.get(request.url.path)
        return httpx.Response(200 if pagina else 404, text=pagina or "")

    async with httpx.AsyncClient(transport=httpx.MockTransport(antwoord)) as client:
        return await _fetch_ministerie(client, asyncio.Semaphore(1), ["test"])


def _pagina(*links: str) -> str:
    return (
        "<html><body><main>"
        + "".join(f'<a href="{pad}">{naam}</a>' for naam, pad in map(_deel, links))
        + "</main></body></html>"
    )


def _deel(link: str) -> tuple[str, str]:
    naam, pad = link.split("|")
    return naam, pad


async def test_organogram_op_een_ander_adres():
    m = "/ministeries/test"
    paginas = {
        m: _pagina(f"Contact|{m}/contact", f"Organisatie|{m}/organisatie-test"),
        f"{m}/organisatie-test": _pagina(
            f"Bekijk het organogram|{m}/organisatie-test/organogram"
        ),
        f"{m}/organisatie-test/organogram": _pagina(
            f"DG Water|{m}/organisatie-test/organogram/dg-water",
            f"Militaire leiding|{m}/organisatie-test/organogram/militaire-leiding",
        ),
        f"{m}/organisatie-test/organogram/militaire-leiding": (
            "<html><body><main><ul><li>Vloot;</li></ul></main></body></html>"
        ),
    }
    assert await _haal(paginas) == [
        Onderdeel("DG Water", DG),
        Onderdeel("Vloot", "dienst"),
    ]
    # Een ministerie zonder pagina is iets anders dan een onvindbaar organogram.
    assert await _haal({}) is None
    del paginas[f"{m}/organisatie-test/organogram"]
    with pytest.raises(_GeenOrganogramError):
        await _haal(paginas)


async def test_een_dienst_uit_tooi_wordt_niet_dubbel(db_session, ministerie):
    naam = f"Waterdienst {uuid.uuid4().hex[:8]}"
    afkorting = f"X{uuid.uuid4().hex[:6].upper()}"
    db_session.add_all(
        [
            OrganisatieEenheid(naam=naam, type="overig", bron="tooi"),
            OrganisatieEenheid(
                naam=f"Weerinstituut {afkorting.lower()}",
                type="overig",
                bron="tooi",
                afkorting=afkorting,
            ),
        ]
    )
    await db_session.flush()
    outcome = await _sync(
        db_session,
        ministerie,
        Onderdeel(f"Directoraat-generaal {naam}", DG),
        Onderdeel(afkorting, "dienst"),
    )
    assert outcome.added == 0


def test_onderdeel_naam_en_type():
    assert onderdeel_naam("Directeur-generaal Werk") == "Directoraat-generaal Werk"
    assert onderdeel_type("Directoraat-generaal Werk") == DG
    assert onderdeel_type("SG-cluster") == "cluster"
    assert onderdeel_type("Inspectie Test") == "agentschap"
    assert onderdeel_type("Regeringscommissaris Test") == "overig"
    assert onderdeel_type("Vastgoedbedrijf Test") == "dienst"


def test_slugs_eerst_de_officiele_naam():
    ministerie = OrganisatieEenheid(
        naam="ministerie van Economische Zaken en Klimaat",
        website="https://www.rijksoverheid.nl/ministeries/ministerie-van-ander/x",
    )
    assert _slugs(ministerie) == [
        "ministerie-van-economische-zaken-en-klimaat",
        "ministerie-van-economische-zaken",
        "ministerie-van-ander",
    ]


@pytest.fixture
async def ministerie(db_session: AsyncSession) -> OrganisatieEenheid:
    eenheid = OrganisatieEenheid(
        naam=f"ministerie van Test {uuid.uuid4().hex[:8]}", type="ministerie"
    )
    db_session.add(eenheid)
    await db_session.flush()
    return eenheid


async def _sync(
    db: AsyncSession, ministerie: OrganisatieEenheid, *onderdelen: Onderdeel
) -> SyncOutcome:
    feed = OrganogramFeed(per_ministerie={ministerie.id: list(onderdelen)})
    return await apply_organogram(db, feed, uuid.uuid4())


async def _onder(db: AsyncSession, parent: OrganisatieEenheid) -> list[str]:
    return sorted(
        (
            await db.execute(
                select(OrganisatieEenheid.naam).where(
                    OrganisatieEenheid.parent_id == parent.id
                )
            )
        ).scalars()
    )


async def _voeg_toe(
    db: AsyncSession, parent: OrganisatieEenheid, naam: str, type_: str, bron: str
) -> OrganisatieEenheid:
    eenheid = OrganisatieEenheid(naam=naam, type=type_, bron=bron, parent_id=parent.id)
    db.add(eenheid)
    await db.flush()
    return eenheid


async def test_nieuwe_onderdelen_en_directies(db_session, ministerie):
    onderdeel = Onderdeel("DG Xyzzy", DG, ("Directie Plugh", "Directie Xyzzy"))
    assert (await _sync(db_session, ministerie, onderdeel)).added == 3
    assert (await _sync(db_session, ministerie, onderdeel)).added == 0


async def test_later_komt_er_een_directie_bij(db_session, ministerie):
    """Vroeger kreeg een bestaand directoraat-generaal nooit nieuwe directies."""
    await _sync(db_session, ministerie, Onderdeel("DG Xyzzy", DG, ("Directie A1",)))
    ruimer = Onderdeel("DG Xyzzy (DGX)", DG, ("Directie A1", "Directie B2"))
    assert (await _sync(db_session, ministerie, ruimer)).added == 1


async def test_onder_een_handmatig_onderdeel_komt_niets(db_session, ministerie):
    dg = await _voeg_toe(db_session, ministerie, "DG Xyzzy", DG, "handmatig")
    outcome = await _sync(
        db_session, ministerie, Onderdeel("Xyzzy", DG, ("Directie Plugh",))
    )
    assert outcome.added == 0
    assert await _onder(db_session, ministerie) == ["DG Xyzzy"]
    assert await _onder(db_session, dg) == []


async def test_een_dienst_die_eerder_directoraat_generaal_heette(
    db_session, ministerie
):
    await _voeg_toe(db_session, ministerie, "Xyzzybedrijf (XB)", DG, BRON)
    outcome = await _sync(db_session, ministerie, Onderdeel("Xyzzybedrijf", "dienst"))
    assert outcome.added == 0


async def test_een_directie_die_ergens_anders_hangt_wordt_niet_dubbel(
    db_session, ministerie
):
    ander = await _voeg_toe(db_session, ministerie, "DG Ander", DG, BRON)
    await _voeg_toe(db_session, ander, "Directie Plugh", "directie", BRON)
    outcome = await _sync(
        db_session, ministerie, Onderdeel("DG Xyzzy", DG, ("Directie Plugh",))
    )
    assert outcome.added == 1
    assert any("ander onderdeel" in note for note in outcome.notes)


async def test_wat_van_de_site_verdwijnt_blijft_bestaan(db_session, ministerie):
    oud = await _voeg_toe(db_session, ministerie, "DG Plover", DG, BRON)
    outcome = await _sync(db_session, ministerie, Onderdeel("DG Xyzzy", DG))
    assert outcome.ended == 0
    assert oud.geldig_tot is None
    assert any("niet meer op de site" in note for note in outcome.notes)


async def test_een_leeg_organogram_is_een_waarschuwing(db_session, ministerie):
    feed = OrganogramFeed(
        leeg=[ministerie.naam],
        zonder_pagina=["ministerie B"],
        niet_gevonden=["ministerie C"],
    )
    outcome = await apply_organogram(db_session, feed, uuid.uuid4())
    assert ministerie.naam in outcome.warnings[0]
    assert "ministerie C" in outcome.warnings[1]
    assert "ministerie B" in outcome.notes[0]


# --- Een herindeling: de app loopt voor op de site ---


async def _verplaats(db: AsyncSession, eenheid: OrganisatieEenheid, **wijziging):
    await OrganisatieEenheidRepository(db).update(
        eenheid.id, OrganisatieEenheidUpdate(**wijziging)
    )


async def test_een_verplaatste_directie_komt_niet_terug(db_session, ministerie):
    onderdeel = Onderdeel("DG Xyzzy", DG, ("Directie Plugh", "Directie Plover"))
    await _sync(db_session, ministerie, onderdeel)
    plugh = await db_session.scalar(
        select(OrganisatieEenheid).where(OrganisatieEenheid.naam == "Directie Plugh")
    )
    ander = OrganisatieEenheid(naam="ministerie van Elders", type="ministerie")
    db_session.add(ander)
    await db_session.flush()
    nieuw_dg = await _voeg_toe(db_session, ander, "DG Nieuw", DG, "handmatig")
    await _verplaats(
        db_session, plugh, parent_id=nieuw_dg.id, naam="Directie Plughbeleid"
    )

    outcome = await _sync(db_session, ministerie, onderdeel)
    assert outcome.added == 0
    assert plugh.parent_id == nieuw_dg.id
    assert any("Directie Plugh. De sync" in note for note in outcome.notes)


async def test_een_beeindigd_onderdeel_komt_niet_terug(db_session, ministerie):
    onderdeel = Onderdeel("DG Xyzzy", DG, ("Directie Plugh",))
    await _sync(db_session, ministerie, onderdeel)
    dg = await db_session.scalar(
        select(OrganisatieEenheid).where(OrganisatieEenheid.naam == "DG Xyzzy")
    )
    await _verplaats(db_session, dg, geldig_tot=date.today())
    ruimer = Onderdeel("DG Xyzzy", DG, ("Directie Plugh", "Directie Plover"))
    assert (await _sync(db_session, ministerie, ruimer)).added == 0


async def test_dezelfde_naam_bij_een_ander_ministerie_komt_er_wel(
    db_session, ministerie
):
    """De geschiedenis telt alleen voor het ministerie waar iets hing."""
    ander = OrganisatieEenheid(naam="ministerie van Elders", type="ministerie")
    db_session.add(ander)
    await db_session.flush()
    await _sync(db_session, ander, Onderdeel("DG Plover", DG, ("Directie Plugh",)))
    outcome = await _sync(
        db_session, ministerie, Onderdeel("DG Xyzzy", DG, ("Directie Plugh",))
    )
    assert outcome.added == 2
