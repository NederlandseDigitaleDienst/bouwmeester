"""Tests voor wat de TOOI-sync met een feed doet.

Dat een te kleine feed of een te grote opruiming niet doorgaat, regelt de runner
voor alle bronnen; zie test_sync_runner.py.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.pending_reconciliation import PendingReconciliation
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.role import PersonRole
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.services.tooi_sync import (
    TooiOrganisatie,
    _parse_rwc,
    apply_tooi,
    nieuwste_json,
)


@pytest.fixture
async def schone_db(db_session: AsyncSession):
    """Verwijder bestaande TOOI-rijen + reconciliations binnen de test-transaction.

    De test-DB bevat productie-achtige TOOI-data (uit eerdere syncs); voor
    sync-unit-tests willen we een schone leistate. De rollback aan het eind
    van de test maakt het ongedaan.
    """
    from sqlalchemy import text

    await db_session.execute(text("DELETE FROM pending_reconciliation"))
    await db_session.execute(text("DELETE FROM tooi_sync_log"))
    await db_session.execute(text("DELETE FROM organisatie_email_domein"))
    # Verwijder plaatsingen die naar TOOI-rijen wijzen, dan de TOOI-rijen
    # zelf. Volgorde: plaatsingen eerst (FK), dan rijen.
    await db_session.execute(
        text(
            "DELETE FROM person_organisatie_eenheid "
            "WHERE organisatie_eenheid_id IN ("
            "  SELECT id FROM organisatie_eenheid WHERE bron='tooi'"
            ")"
        )
    )
    await db_session.execute(text("DELETE FROM organisatie_eenheid WHERE bron='tooi'"))
    await db_session.flush()


@pytest.fixture
async def synth_groepen(db_session: AsyncSession, schone_db):
    """Maak een paar synthetische groepen aan zodat parent-resolutie werkt.

    De migratie heeft synthetische groepen al gevuld; deze fixture vult
    aan voor edge-cases waar de migratie hem nog niet heeft gedraaid.
    """
    namen = [
        "Gemeenten",
        "Provincies",
        "ZBO's en agentschappen",
        "Hoge Colleges van Staat",
    ]
    bestaand_namen = set(
        (
            await db_session.execute(
                select(OrganisatieEenheid.naam).where(
                    OrganisatieEenheid.bron == "synthetisch",
                    OrganisatieEenheid.naam.in_(namen),
                )
            )
        )
        .scalars()
        .all()
    )
    rows = []
    for naam in namen:
        if naam in bestaand_namen:
            continue
        row = OrganisatieEenheid(
            naam=naam,
            type="synthetische_groep",
            bron="synthetisch",
        )
        db_session.add(row)
        rows.append(row)
    await db_session.flush()
    yield rows


def _make_org(
    *,
    code: str = "x",
    naam: str = "test",
    afkorting: str | None = None,
    rwc: str = "rwc_zbo_compleet",
    type_: str = "zbo",
    parent: str | None = "ZBO's en agentschappen",
    einddatum=None,
) -> TooiOrganisatie:
    return TooiOrganisatie(
        tooi_uri=f"https://identifier.overheid.nl/tooi/id/test/{code}",
        naam=naam,
        afkorting=afkorting,
        organisatiecode=code,
        organisatiesoort=None,
        einddatum=einddatum,
        rwc_lijst=rwc,
        rwc_default_type=type_,
        rwc_default_parent_synth=parent,
    )


async def test_sync_voegt_nieuwe_organisaties_toe(
    db_session: AsyncSession, synth_groepen
):
    feed = [
        _make_org(code="a", naam="ZBO Alpha"),
        _make_org(code="b", naam="ZBO Beta"),
    ]

    stats = await apply_tooi(db_session, feed, uuid.uuid4())
    assert stats.added == 2
    assert stats.warnings == []

    rows = (
        (
            await db_session.execute(
                select(OrganisatieEenheid).where(OrganisatieEenheid.bron == "tooi")
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 2


async def test_sync_idempotent(db_session: AsyncSession, synth_groepen):
    feed = [_make_org(code="a", naam="ZBO Alpha")]

    s1 = await apply_tooi(db_session, feed, uuid.uuid4())
    assert s1.added == 1

    s2 = await apply_tooi(db_session, feed, uuid.uuid4())
    assert s2.added == 0
    assert s2.changed == 0


async def test_sync_detecteert_conflict_met_handmatig(
    db_session: AsyncSession, synth_groepen
):
    """Handmatige rij met zelfde naam levert pending_reconciliation."""
    handmatig = OrganisatieEenheid(
        naam="ZBO Alpha",
        type="zbo",
        bron="handmatig",
    )
    db_session.add(handmatig)
    await db_session.flush()

    feed = [_make_org(code="a", naam="ZBO Alpha")]

    stats = await apply_tooi(db_session, feed, uuid.uuid4())
    assert stats.added == 1
    assert len(stats.warnings) == 1

    pendings = (await db_session.execute(select(PendingReconciliation))).scalars().all()
    assert len(pendings) == 1
    assert pendings[0].handmatige_id == handmatig.id


async def test_sync_detecteert_conflict_met_dg_prefix(
    db_session: AsyncSession, synth_groepen
):
    """Handmatige 'X' matcht met TOOI 'DG X' (en agentschap Y, Rijksvastgoed (RVB))."""
    handmatige_namen = [
        "Digitalisering en Overheidsorganisatie",
        "Rijksvastgoedbedrijf",
    ]
    tooi_namen = [
        "DG Digitalisering en Overheidsorganisatie",
        "Rijksvastgoedbedrijf (RVB)",
    ]
    for naam in handmatige_namen:
        db_session.add(OrganisatieEenheid(naam=naam, type="zbo", bron="handmatig"))
    await db_session.flush()

    feed = [_make_org(code=str(i), naam=n) for i, n in enumerate(tooi_namen)]

    await apply_tooi(db_session, feed, uuid.uuid4())
    conflicten = (
        (await db_session.execute(select(PendingReconciliation))).scalars().all()
    )
    assert len(conflicten) == 2


async def test_sync_soft_delete_en_reactivate(db_session: AsyncSession, synth_groepen):
    """Verdwijnen uit feed -> geldig_tot=today; weer in feed -> geldig_tot=NULL."""
    alle = [_make_org(code=str(i), naam=f"ZBO {i}") for i in range(3)]
    await apply_tooi(db_session, alle, uuid.uuid4())

    tweede = await apply_tooi(db_session, alle[:2], uuid.uuid4())
    assert (tweede.ended, tweede.existing) == (1, 3)
    weg = (
        await db_session.execute(
            select(OrganisatieEenheid).where(OrganisatieEenheid.naam == "ZBO 2")
        )
    ).scalar_one()
    assert weg.geldig_tot == date.today()

    await apply_tooi(db_session, alle, uuid.uuid4())
    assert weg.geldig_tot is None


async def test_opgeheven_in_tooi_komt_in_het_logboek(
    db_session: AsyncSession, synth_groepen
):
    await apply_tooi(db_session, [_make_org(code="a", naam="ZBO Oud")], uuid.uuid4())
    gisteren = date.today() - timedelta(days=1)
    run_id = uuid.uuid4()
    outcome = await apply_tooi(
        db_session, [_make_org(code="a", naam="ZBO Oud", einddatum=gisteren)], run_id
    )
    assert outcome.ended == 1
    log = (
        await db_session.execute(
            select(TooiSyncLog).where(TooiSyncLog.sync_run_id == run_id)
        )
    ).scalar_one()
    assert log.action == "soft_delete"


@pytest.mark.parametrize("hangt_eraan", [None, "node", "plaatsing"])
async def test_een_opgeheven_ministerie_eindigt_als_er_niets_meer_aan_hangt(
    db_session: AsyncSession, synth_groepen, hangt_eraan
):
    def org(einddatum=None) -> TooiOrganisatie:
        return _make_org(
            code="min",
            naam="ministerie van Xyzzy",
            type_="ministerie",
            parent=None,
            einddatum=einddatum,
        )

    await apply_tooi(db_session, [org()], uuid.uuid4())
    ministerie = (
        await db_session.execute(
            select(OrganisatieEenheid).where(
                OrganisatieEenheid.naam == "ministerie van Xyzzy"
            )
        )
    ).scalar_one()

    async def plaats(bron: str) -> None:
        persoon = Person(naam=f"Kim {uuid.uuid4().hex}")
        db_session.add(persoon)
        await db_session.flush()
        db_session.add(
            PersonOrganisatieEenheid(
                person_id=persoon.id,
                organisatie_eenheid_id=ministerie.id,
                start_datum=date(2026, 1, 1),
                bron=bron,
            )
        )

    # De minister houdt het ministerie niet in leven.
    await plaats("kabinet_yaml")
    if hangt_eraan == "plaatsing":
        await plaats("handmatig")
    elif hangt_eraan == "node":
        db_session.add(
            CorpusNode(
                title="Dossier",
                node_type="dossier",
                organisatie_eenheid_id=ministerie.id,
            )
        )
    await db_session.flush()

    gisteren = date.today() - timedelta(days=1)
    outcome = await apply_tooi(db_session, [org(gisteren)], uuid.uuid4())
    if hangt_eraan is None:
        assert (ministerie.geldig_tot, outcome.warnings) == (gisteren, [])
    else:
        assert ministerie.geldig_tot is None
        assert "er hangt nog aan: 1 " in outcome.warnings[0]


async def _eenheid_met_leiding(
    db: AsyncSession, org: TooiOrganisatie, **rol
) -> tuple[OrganisatieEenheid, PersonRole]:
    await apply_tooi(db, [org], uuid.uuid4())
    eenheid = (
        await db.scalars(
            select(OrganisatieEenheid).where(OrganisatieEenheid.naam == org.naam)
        )
    ).one()
    persoon = Person(naam=f"Kim {uuid.uuid4().hex}")
    db.add(persoon)
    await db.flush()
    role = PersonRole(
        person_id=persoon.id,
        organisatie_eenheid_id=eenheid.id,
        **{"role_id": "unit_manager", "start_datum": date(2026, 1, 1)} | rol,
    )
    db.add(role)
    await db.flush()
    return eenheid, role


@pytest.mark.parametrize("type_", ["zbo", "ministerie"])
@pytest.mark.parametrize("dagen", [-1, 30])
async def test_wie_een_opgeheven_eenheid_leidt_verliest_de_rol(
    db_session: AsyncSession, synth_groepen, type_, dagen
):
    """Op de laatste dag van de eenheid, ook als die nog moet komen."""
    wat = {"code": "a", "naam": "Xyzzy", "type_": type_}
    eenheid, rol = await _eenheid_met_leiding(db_session, _make_org(**wat))
    einde = date.today() + timedelta(days=dagen)
    run_id = uuid.uuid4()
    await apply_tooi(db_session, [_make_org(**wat, einddatum=einde)], run_id)
    assert (eenheid.geldig_tot, rol.eind_datum) == (einde, einde)
    log = (
        await db_session.scalars(
            select(TooiSyncLog).where(TooiSyncLog.sync_run_id == run_id)
        )
    ).one()
    assert log.note.endswith("rol van leidinggevende gestopt: 1")

    # Vervroegt TOOI het einde, dan gaat de rol mee.
    eerder = einde - timedelta(days=5)
    await apply_tooi(db_session, [_make_org(**wat, einddatum=eerder)], uuid.uuid4())
    assert (eenheid.geldig_tot, rol.eind_datum) == (eerder, eerder)

    # Rechten komen niet vanzelf terug.
    await apply_tooi(db_session, [_make_org(**wat)], uuid.uuid4())
    assert (eenheid.geldig_tot, rol.eind_datum) == (None, eerder)


async def test_afwezig_in_tooi_stopt_de_rol_ook(
    db_session: AsyncSession, synth_groepen
):
    eenheid, rol = await _eenheid_met_leiding(db_session, _make_org(naam="ZBO Weg"))
    await apply_tooi(db_session, [], uuid.uuid4())
    assert eenheid.geldig_tot == rol.eind_datum == date.today()


async def test_tooi_laat_andere_rollen_en_eerdere_gevallen_staan(
    db_session: AsyncSession, synth_groepen
):
    gisteren = date.today() - timedelta(days=1)
    oud = _make_org(code="oud", naam="ZBO Oud", einddatum=gisteren)
    _, eerder = await _eenheid_met_leiding(db_session, oud)
    ander = _make_org(code="b", naam="ZBO Ander")
    _, lezer = await _eenheid_met_leiding(db_session, ander, role_id="viewer")
    handwerk, blijft = await _eenheid_met_leiding(
        db_session, _make_org(code="c", naam="ZBO Hand")
    )
    handwerk.by_hand = ["geldig_tot"]

    await apply_tooi(
        db_session,
        [
            oud,
            _make_org(code="b", naam="ZBO Ander", einddatum=gisteren),
            _make_org(code="c", naam="ZBO Hand", einddatum=gisteren),
        ],
        uuid.uuid4(),
    )
    assert handwerk.geldig_tot is None
    assert [r.eind_datum for r in (eerder, lezer, blijft)] == [None, None, None]


async def test_een_andere_rol_houdt_een_ministerie_tegen(
    db_session: AsyncSession, synth_groepen
):
    wat = {"code": "m", "naam": "Xyzzy", "type_": "ministerie", "parent": None}
    eenheid, _ = await _eenheid_met_leiding(
        db_session, _make_org(**wat), role_id="viewer"
    )
    gisteren = date.today() - timedelta(days=1)
    outcome = await apply_tooi(
        db_session, [_make_org(**wat, einddatum=gisteren)], uuid.uuid4()
    )
    assert eenheid.geldig_tot is None
    assert "1 rollen" in outcome.warnings[0]


async def _ministerie_conflict(db: AsyncSession, naam: str) -> OrganisatieEenheid:
    handmatig = OrganisatieEenheid(naam=naam, type="ministerie", bron="handmatig")
    db.add(handmatig)
    await db.flush()
    return handmatig


def _ministerie_feed(naam: str) -> list[TooiOrganisatie]:
    return [
        _make_org(
            code="min",
            naam=f"ministerie van {naam}",
            rwc="rwc_ministeries_compleet",
            type_="ministerie",
            parent=None,
        )
    ]


async def test_een_nieuw_dubbel_ministerie_gaat_meteen_samen(
    db_session: AsyncSession, synth_groepen
):
    handmatig = await _ministerie_conflict(db_session, "Testzaken")
    await apply_tooi(db_session, _ministerie_feed("Testzaken"), uuid.uuid4())
    assert handmatig.tooi_uri == "https://identifier.overheid.nl/tooi/id/test/min"
    assert handmatig.bron == "tooi"


async def test_een_ouder_conflict_blijft_voor_een_beheerder(
    db_session: AsyncSession, synth_groepen
):
    """Samenvoegen is niet terug te draaien; een latere ronde beslist niet alsnog."""
    await apply_tooi(db_session, _ministerie_feed("Testzaken"), uuid.uuid4())
    kandidaat = (
        await db_session.execute(
            select(OrganisatieEenheid).where(OrganisatieEenheid.bron == "tooi")
        )
    ).scalar_one()
    handmatig = await _ministerie_conflict(db_session, "Testzaken")
    conflict = PendingReconciliation(
        resource_type="organisatie_eenheid",
        handmatige_id=handmatig.id,
        kandidaat_id=kandidaat.id,
        kandidaat_bron="tooi",
        match_reden="naam_normalized",
    )
    db_session.add(conflict)
    await db_session.flush()

    await apply_tooi(db_session, _ministerie_feed("Testzaken"), uuid.uuid4())
    assert conflict.status == "open"
    assert handmatig.tooi_uri is None


def test_parse_rwc_unescapes_html_entities() -> None:
    """JSON-LD-bron levert &amp;; _parse_rwc moet naam/afkorting ontescapen."""
    node = {
        "@id": "https://identifier.overheid.nl/tooi/id/test/ao",
        "@type": ["https://identifier.overheid.nl/tooi/def/ont/Ministerie"],
        "https://identifier.overheid.nl/tooi/def/ont/voorkeursnaamInclSoort": [
            {"@value": "Directie Ambtenaar &amp; Organisatie (A&amp;O)"}
        ],
        "https://identifier.overheid.nl/tooi/def/ont/afkorting": [
            {"@value": "A&amp;O"}
        ],
    }
    orgs = _parse_rwc("rwc_ministeries_compleet", "ministerie", None, [node])
    assert len(orgs) == 1
    assert orgs[0].naam == "Directie Ambtenaar & Organisatie (A&O)"
    assert orgs[0].afkorting == "A&O"


def test_nieuwste_json_neemt_de_hoogste_versie_die_er_nog_is() -> None:
    def versie(nummer: int, weg: str = "false", soort: str = "json") -> str:
        return (
            f'<expression label="{nummer}"><metadata/><manifestation label="{soort}">'
            f'<item label="lijst_{nummer}.{soort}" _deleted="{weg}"/>'
            "</manifestation></expression>"
        )

    def manifest(*versies: str) -> bytes:
        kop = '<?xml version="1.0" encoding="utf-8"?>'
        return f"{kop}<work>{''.join(versies)}</work>".encode()

    # 10 is hoger dan 9; 11 is ingetrokken en van 12 is er nog geen JSON.
    alles = manifest(
        versie(9), versie(10), versie(11, weg="true"), versie(12, soort="ttl")
    )
    assert nieuwste_json(alles) == "10/json/lijst_10.json"
    assert nieuwste_json(manifest()) is None
