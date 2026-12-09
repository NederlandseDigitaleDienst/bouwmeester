"""Onboarding into Mattermost: which teams and channels a person should get,
the sync that adds them, and circle management.

Mattermost itself is replaced by a fake that records what was asked.
"""

import pytest
from sqlalchemy import select

from bouwmeester.models.kring import Kring
from bouwmeester.models.mattermost_lidmaatschap import MattermostLidmaatschap
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.org_placement_request import OrgPlacementRequest
from bouwmeester.services.onboarding_service import (
    sync_mattermost,
    vereiste_lidmaatschappen,
)
from tests.factories import client_as, grant_role, make_org, make_person, place


class _NepMattermost:
    """Records calls; team t-nee refuses new members."""

    leden: set[tuple[str, str]] = set()
    kanalen: list[tuple[str, str]] = []
    gebruikers: dict[str, dict] = {}

    def __init__(self, _db):
        pass

    async def is_enabled(self):
        return True

    async def teams_info(self):
        return {"t-1": {"slug": "t1", "display_name": "Team Een"}}

    async def is_team_member(self, team_id, user_id):
        return (team_id, user_id) in self.leden

    async def add_team_member(self, team_id, user_id):
        if team_id == "t-nee":
            return False
        type(self).leden.add((team_id, user_id))
        return True

    async def add_channel_member(self, channel_id, user_id):
        type(self).kanalen.append((channel_id, user_id))
        return True

    async def get_channel(self, channel_id):
        return {"display_name": f"Kanaal {channel_id}"}

    async def bot_channels(self):
        return [
            {
                "channel_id": "c-1",
                "display_name": "Kanaal c-1",
                "team_id": "t-1",
                "is_private": False,
            }
        ]

    async def get_user_by_email(self, email):
        return self.gebruikers.get(email.lower())


@pytest.fixture
def nep_mm(monkeypatch):
    _NepMattermost.leden = set()
    _NepMattermost.kanalen = []
    _NepMattermost.gebruikers = {}
    monkeypatch.setattr(
        "bouwmeester.services.mattermost_service.MattermostService", _NepMattermost
    )
    return _NepMattermost


@pytest.fixture
async def boom(db_session):
    directie = await make_org(db_session, "Directie M", "directie")
    team = await make_org(db_session, "Team M1", "team", directie)
    return {"directie": directie, "team": team}


async def _koppel(db_session, scope_id, team="t-1", kanalen=("c-1",), sub=True):
    db_session.add(
        MattermostLidmaatschap(
            scope_type="eenheid",
            scope_id=scope_id,
            team_id=team,
            channel_ids=list(kanalen),
            met_subeenheden=sub,
        )
    )
    await db_session.flush()


async def test_required_follows_placement_and_inheritance(db_session, boom):
    p = await make_person(db_session, "Nieuw Een")
    await place(db_session, p, boom["team"])
    await _koppel(db_session, boom["directie"].id, kanalen=("c-1", "c-2"))
    assert await vereiste_lidmaatschappen(db_session, p.id) == {"t-1": ["c-1", "c-2"]}
    # Without inheritance, only people placed in the directie itself.
    row = (await db_session.execute(select(MattermostLidmaatschap))).scalar_one()
    row.met_subeenheden = False
    await db_session.flush()
    assert await vereiste_lidmaatschappen(db_session, p.id) == {}


async def test_sync_adds_team_then_channels_and_is_idempotent(db_session, boom, nep_mm):
    p = await make_person(db_session, "Nieuw Twee")
    await place(db_session, p, boom["team"])
    db_session.add(
        MattermostUser(
            person_id=p.id, mattermost_user_id="u-2", mattermost_username="n2"
        )
    )
    await _koppel(db_session, boom["directie"].id)
    eerste = await sync_mattermost(db_session, p)
    assert eerste.toegevoegd == ["Team Een", "Team Een / Kanaal c-1"]
    assert eerste.mislukt == []
    tweede = await sync_mattermost(db_session, p)
    assert tweede.al_lid == ["Team Een"]
    assert ("t-1", "u-2") in nep_mm.leden


async def test_sync_without_link_matches_verified_email_only(db_session, boom, nep_mm):
    p = await make_person(db_session, "Nieuw Drie")
    await place(db_session, p, boom["team"])
    await _koppel(db_session, boom["directie"].id)
    nep_mm.gebruikers[p.oidc_email.lower()] = {
        "id": "u-3",
        "username": "nieuw3",
        "email": p.oidc_email,
    }
    resultaat = await sync_mattermost(db_session, p)
    assert "Team Een" in resultaat.toegevoegd
    link = (
        await db_session.execute(
            select(MattermostUser).where(MattermostUser.person_id == p.id)
        )
    ).scalar_one()
    assert link.mattermost_user_id == "u-3"

    # No verified login email (oidc_email empty): no match, a clear reason.
    q = await make_person(db_session, "Nieuw Vier", account=False)
    await place(db_session, q, boom["team"])
    nep_mm.gebruikers[q.email.lower()] = {
        "id": "u-4",
        "username": "n4",
        "email": q.email,
    }
    resultaat = await sync_mattermost(db_session, q)
    assert resultaat.toegevoegd == []
    assert "gekoppeld" in (resultaat.reden or "")


async def test_sync_reports_a_refused_team(db_session, boom, nep_mm):
    p = await make_person(db_session, "Nieuw Vijf")
    await place(db_session, p, boom["team"])
    db_session.add(
        MattermostUser(
            person_id=p.id, mattermost_user_id="u-5", mattermost_username="n5"
        )
    )
    await _koppel(db_session, boom["directie"].id, team="t-nee")
    resultaat = await sync_mattermost(db_session, p)
    assert resultaat.mislukt == ["t-nee"]
    assert nep_mm.kanalen == []


async def test_approving_a_placement_runs_the_sync(db_session, boom, nep_mm):
    manager = await make_person(db_session, "Manager Zes")
    await grant_role(db_session, manager, "super_admin")
    nieuw = await make_person(db_session, "Nieuw Zeven")
    db_session.add(
        MattermostUser(
            person_id=nieuw.id, mattermost_user_id="u-7", mattermost_username="n7"
        )
    )
    await _koppel(db_session, boom["directie"].id)
    verzoek = OrgPlacementRequest(
        person_id=nieuw.id,
        organisatie_eenheid_id=boom["team"].id,
        dienstverband="in_dienst",
    )
    db_session.add(verzoek)
    await db_session.flush()
    async with client_as(db_session, manager) as c:
        resp = await c.post(f"/api/org-placements/{verzoek.id}/approve")
    assert resp.status_code == 200, resp.text
    assert ("t-1", "u-7") in nep_mm.leden


async def test_lidmaatschap_needs_org_manage(db_session, boom, nep_mm):
    gewoon = await make_person(db_session, "Gewoon Acht")
    await grant_role(db_session, gewoon, "viewer", boom["directie"])
    body = {
        "scope_type": "eenheid",
        "scope_id": str(boom["directie"].id),
        "team_id": "t-1",
        "channel_ids": ["c-1"],
    }
    async with client_as(db_session, gewoon) as c:
        assert (
            await c.post("/api/mattermost/lidmaatschappen", json=body)
        ).status_code == 403
    beheerder = await make_person(db_session, "Beheer Negen")
    await grant_role(db_session, beheerder, "super_admin")
    async with client_as(db_session, beheerder) as c:
        resp = await c.post("/api/mattermost/lidmaatschappen", json=body)
        assert resp.status_code == 201, resp.text
        lijst = await c.get(
            f"/api/mattermost/lidmaatschappen?scope_type=eenheid&scope_id={boom['directie'].id}"
        )
        assert lijst.json()[0]["team_naam"] == "Team Een"


async def test_only_super_admins_manage_circles(db_session, boom):
    gewoon = await make_person(db_session, "Gewoon Tien")
    await grant_role(db_session, gewoon, "unit_manager", boom["directie"])
    async with client_as(db_session, gewoon) as c:
        assert (
            await c.post("/api/kringen", json={"naam": "X", "slug": "x"})
        ).status_code == 403
        assert (await c.get("/api/kringen")).status_code == 403
    beheerder = await make_person(db_session, "Beheer Elf")
    await grant_role(db_session, beheerder, "super_admin")
    async with client_as(db_session, beheerder) as c:
        kring = (
            await c.post("/api/kringen", json={"naam": "Kring X", "slug": "kring-x"})
        ).json()
        resp = await c.post(
            f"/api/kringen/{kring['id']}/eenheden",
            json={"organisatie_eenheid_id": str(boom["directie"].id)},
        )
        assert resp.json()["eenheden"][0]["naam"] == "Directie M"
        assert (
            await c.post("/api/kringen", json={"naam": "Dubbel", "slug": "kring-x"})
        ).status_code == 409
    lid = await make_person(db_session, "Lid Twaalf")
    await place(db_session, lid, boom["team"])
    async with client_as(db_session, lid) as c:
        mijn = (await c.get("/api/kringen/mijn")).json()
    assert [k["slug"] for k in mijn] == ["kring-x"]
    assert str(boom["team"].id) in mijn[0]["eenheid_ids"]
    assert (await db_session.execute(select(Kring))).scalar_one().naam == "Kring X"
