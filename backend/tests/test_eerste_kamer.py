"""Tests voor de leden van de Eerste Kamer. De namen zijn verzonnen."""

from __future__ import annotations

import uuid
from datetime import date, datetime

import pytest
from sqlalchemy import select

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.services import eerste_kamer
from bouwmeester.services.eerste_kamer import (
    Senator,
    apply_eerste_kamer,
    fetch_eerste_kamer,
    parse_ledenlijst,
    parse_lid,
)
from bouwmeester.services.syncs.base import SuspiciousResultError, SyncOutcome


def _regel(naam: str, url: str, geboren: str = "01-12-1988") -> str:
    return (
        f'<li><a href="/persoon/{url}"><img alt="foto van {naam}"/><div>{naam}</div>'
        "<div>ABC</div><div>Anci&euml;nniteit: 1053 dagen</div>"
        f"<div>Geboortedatum: {geboren}</div></a></li>"
    )


def _lid(samenvatting: str) -> str:
    return (
        f'<html><head><meta name="Description" content="{samenvatting}"></head>'
        "<body></body></html>"
    )


def test_parse_ledenlijst():
    leden = parse_ledenlijst(
        "<html><body>"
        '<a href="persoon/kim"><span>Voorzitter</span></a>'
        + _regel("prof. dr. K.A. van Test-Dé MSc", "kim")
        + _regel("mr. R.Sj. Test LL.M.", "robin", "")
        + "</body></html>"
    )
    assert [(x.achternaam, x.fractie, x.geboortedatum) for x in leden] == [
        ("van Test-Dé", "ABC", date(1988, 12, 1)),
        ("Test", "ABC", None),
    ]


@pytest.mark.parametrize(
    ("samenvatting", "verwacht"),
    [
        (
            "Kim van Test (1960) is vanaf 11 juni 2019 lid van de ABC-fractie in de "
            "Eerste Kamer. Zij is vicevoorzitter sinds 1 mei 2024.",
            ("Kim van Test", date(2019, 6, 11)),
        ),
        # Van fractie gewisseld: lid sinds de eerste.
        (
            "Kim (Sam) Test (1954) is sinds 3 juni 2025 lid van de ABC-fractie in de "
            "Eerste Kamer. Van 13 juni 2023 tot 3 juni 2025 was hij lid van de "
            "DEF-fractie.",
            ("Kim Test", date(2023, 6, 13)),
        ),
        # Een tijd weggeweest: dan telt alleen de laatste periode.
        (
            "Kim Test is sinds 12 december 2023 lid. Kim was eerder lid van "
            "28 maart 2017 tot 12 juni 2023.",
            ("Kim Test", date(2023, 12, 12)),
        ),
        ("De Eerste Kamer vergadert.", None),
    ],
)
def test_parse_lid(samenvatting, verwacht):
    assert parse_lid(_lid(samenvatting)) == verwacht


@pytest.fixture
async def kamer(db_session, monkeypatch):
    naam = f"Eerste Kamer {uuid.uuid4().hex[:8]}"
    monkeypatch.setattr(eerste_kamer, "EENHEID_NAAM", naam)
    monkeypatch.setattr(eerste_kamer, "_SECONDEN_TUSSEN_PAGINAS", 0)
    eenheid = OrganisatieEenheid(naam=naam, type="staten_generaal")
    db_session.add(eenheid)
    await db_session.flush()
    return eenheid


async def _sync(db, eenheid, leden, tk=()) -> SyncOutcome:
    stats = SyncOutcome()
    await apply_eerste_kamer(db, eenheid, leden, list(tk), uuid.uuid4(), stats)
    await db.flush()
    return stats


async def _leden(db, eenheid):
    return [
        tuple(r)
        for r in await db.execute(
            select(
                Person.naam,
                PersonOrganisatieEenheid.functietitel,
                PersonOrganisatieEenheid.start_datum,
                PersonOrganisatieEenheid.eind_datum,
            )
            .join(Person, Person.id == PersonOrganisatieEenheid.person_id)
            .where(PersonOrganisatieEenheid.organisatie_eenheid_id == eenheid.id)
            .order_by(Person.naam)
        )
    ]


async def _oude_plaatsing(db, eenheid, naam, tk_id, sinds=None) -> Person:
    """Zoals de sync ze maakte toen de bron geen begindatum gaf."""
    persoon = Person(naam=naam, bron="tk_odata", tk_persoon_id=tk_id)
    db.add(persoon)
    await db.flush()
    db.add(
        PersonOrganisatieEenheid(
            person_id=persoon.id,
            organisatie_eenheid_id=eenheid.id,
            bron="tk_odata",
            functietitel="Eerste Kamerlid (OUD)",
            start_datum=sinds or date(2026, 5, 1),
            created_at=datetime(2026, 5, 1, 12).astimezone(),
        )
    )
    await db.flush()
    return persoon


def _tk(tk_id, achternaam, geboren="1960-01-01", gewijzigd="2023-08-29"):
    return {
        "Id": tk_id,
        "Achternaam": achternaam,
        "Geboortedatum": geboren,
        "GewijzigdOp": f"{gewijzigd}T13:09:45+02:00",
    }


async def test_leden_komen_van_de_kamer_zelf(db_session, kamer):
    blijft, weg = uuid.uuid4().hex, uuid.uuid4().hex
    await _oude_plaatsing(db_session, kamer, "Kim Zittend", blijft)
    await _oude_plaatsing(db_session, kamer, "Robin Oudlid", weg)
    leden = [
        Senator(
            "Zittend", "ABC", "/1", date(1960, 1, 1), "Kim Zittend", date(2023, 6, 13)
        ),
        Senator("Nieuwtest", "DEF", "/2", None, "Sam Nieuwtest", date(2024, 2, 6)),
    ]
    tk = [_tk(blijft, "Zittend"), _tk(weg, "Oudlid", "1950-01-01")]
    await _sync(db_session, kamer, leden, tk)
    # Wie al weg was voor de sync begon, is nooit lid geweest in de app.
    verwacht = [
        ("Kim Zittend", "Eerste Kamerlid (ABC)", date(2023, 6, 13), None),
        ("Sam Nieuwtest", "Eerste Kamerlid (DEF)", date(2024, 2, 6), None),
    ]
    assert await _leden(db_session, kamer) == verwacht
    nogmaals = await _sync(db_session, kamer, leden, tk)
    assert (nogmaals.added, nogmaals.changed, nogmaals.ended) == (0, 0, 0)


async def test_wie_nu_vertrekt_krijgt_een_einddatum(db_session, kamer):
    tk_id = uuid.uuid4().hex
    await _oude_plaatsing(db_session, kamer, "Kim Weg", tk_id, date(2023, 6, 13))
    stats = await _sync(db_session, kamer, [], [_tk(tk_id, "Weg")])
    assert stats.ended == 1
    assert (await _leden(db_session, kamer))[0][3] == date.today()


async def test_naamgenoot_met_account_blijft_erbuiten(db_session, kamer):
    naam = f"Kim {uuid.uuid4().hex}"
    db_session.add(Person(naam=naam, email=f"{uuid.uuid4().hex}@example.com"))
    await db_session.flush()
    stats = await _sync(db_session, kamer, [Senator("x", "ABC", "/1", None, naam)])
    assert await _leden(db_session, kamer) == []
    assert "naamgenoot" in stats.notes[0]


@pytest.mark.parametrize("aantal", [12, 76])
async def test_een_aantal_dat_niet_kan_wordt_tegengehouden(
    db_session, kamer, monkeypatch, aantal
):
    async def pagina(_client, _url):
        return "".join(_regel(f"K. Test{i}", str(i)) for i in range(aantal))

    monkeypatch.setattr(eerste_kamer, "get_text", pagina)
    with pytest.raises(SuspiciousResultError, match=f"{aantal} namen"):
        await fetch_eerste_kamer(db_session)


async def test_alleen_nieuwe_leden_worden_opgezocht(db_session, kamer, monkeypatch):
    bekend = await _oude_plaatsing(
        db_session, kamer, "Kim van Bekend", uuid.uuid4().hex, date(2023, 6, 13)
    )
    gelezen = []

    async def pagina(_client, url):
        if url.endswith("/alle_leden"):
            return _regel("drs. K. van Bekend", "kim") + "".join(
                _regel(f"R. Nieuw{'x' * i}", str(i)) for i in range(71)
            )
        gelezen.append(url)
        return _lid("Robin Nieuw is vanaf 1 mei 2026 lid van de Eerste Kamer.")

    monkeypatch.setattr(eerste_kamer, "get_text", pagina)
    leden = await fetch_eerste_kamer(db_session)
    assert leden[0].person_id == bekend.id
    assert len(gelezen) == 71
