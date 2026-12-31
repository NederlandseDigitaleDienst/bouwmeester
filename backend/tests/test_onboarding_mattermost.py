"""Onboarding into Mattermost: which teams and channels a person should get,
the sync that adds them, and circle management.

Mattermost itself is replaced by a fake that records what was asked.
"""

from datetime import date

import httpx
import pytest
from sqlalchemy import select

from bouwmeester.models.kring import (
    Kring,
    KringEenheid,
    KringSamenwerkingsverband,
)
from bouwmeester.models.mattermost_lidmaatschap import MattermostLidmaatschap
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.org_placement_request import OrgPlacementRequest
from bouwmeester.models.persoon_samenwerkingsverband import (
    PersoonSamenwerkingsverband,
)
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.services.mattermost_service import MattermostService
from bouwmeester.services.merge_organisatie_eenheden import (
    merge_organisatie_eenheden,
)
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

    async def team_permissions(self):
        return {"t-1": {"add_user_to_team"}}

    async def close(self):
        pass

    async def is_channel_member(self, channel_id, user_id):
        return (channel_id, user_id) in self.kanalen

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
            },
            {
                "channel_id": "c-geheim",
                "display_name": "Casus Geheim",
                "team_id": "t-1",
                "is_private": True,
            },
        ]

    async def get_user_by_email(self, email):
        return self.gebruikers.get(email.lower())

    async def login_email_is_verified(self, mm_user):
        return self.email_geverifieerd


@pytest.fixture
def nep_mm(monkeypatch):
    _NepMattermost.leden = set()
    _NepMattermost.kanalen = []
    _NepMattermost.gebruikers = {}
    _NepMattermost.email_geverifieerd = True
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
    assert tweede.al_lid == ["Team Een", "Team Een / Kanaal c-1"]
    assert tweede.toegevoegd == []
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


async def test_no_email_match_when_mattermost_does_not_verify(db_session, boom, nep_mm):
    """Anyone could have registered there with a colleague's address."""
    nep_mm.email_geverifieerd = False
    p = await make_person(db_session, "Nieuw Zes")
    await place(db_session, p, boom["team"])
    await _koppel(db_session, boom["directie"].id)
    nep_mm.gebruikers[p.oidc_email.lower()] = {
        "id": "u-6",
        "username": "iemand",
        "email": p.oidc_email,
    }
    resultaat = await sync_mattermost(db_session, p)
    assert resultaat.toegevoegd == []
    assert "gekoppeld" in (resultaat.reden or "")
    assert nep_mm.leden == set()


_LOKAAL_DICHT = {
    "EnableSignUpWithEmail": "false",
    "EnableSignInWithEmail": "false",
    "EnableSignInWithUsername": "false",
}


@pytest.mark.parametrize(
    ("mm_user", "status", "config", "verwacht"),
    [
        # Visible as single sign-on: the settings no longer matter.
        ({"auth_service": "gitlab"}, 200, {}, True),
        ({"auth_service": ""}, 200, {"RequireEmailVerification": "true"}, True),
        ({}, 200, _LOKAAL_DICHT, True),
        # Closed sign-up alone leaves older local accounts able to log in.
        ({}, 200, {**_LOKAAL_DICHT, "EnableSignInWithEmail": "true"}, False),
        ({}, 200, {**_LOKAAL_DICHT, "EnableSignUpWithEmail": "true"}, False),
        ({}, 200, {}, False),
        ({}, 200, [], False),
        ({}, 500, {}, False),
    ],
)
async def test_login_email_is_verified(
    db_session, monkeypatch, mm_user, status, config, verwacht
):
    svc = MattermostService(db_session)
    client = httpx.AsyncClient(
        transport=httpx.MockTransport(lambda _: httpx.Response(status, json=config)),
        base_url="http://mock-mattermost",
    )

    async def _client():
        return client

    monkeypatch.setattr(svc, "_get_client", _client)
    assert await svc.login_email_is_verified({"id": "u", **mm_user}) is verwacht
    await client.aclose()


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


async def _in_mattermost(db_session, person, mm_id, *leden):
    db_session.add(
        MattermostUser(
            person_id=person.id, mattermost_user_id=mm_id, mattermost_username=mm_id
        )
    )
    await db_session.flush()
    for wat in leden:
        (
            _NepMattermost.leden.add
            if wat.startswith("t-")
            else _NepMattermost.kanalen.append
        )((wat, mm_id))


def _body(scope_type, scope_id, *kanalen, team="t-1"):
    return {
        "scope_type": scope_type,
        "scope_id": str(scope_id),
        "team_id": team,
        "channel_ids": list(kanalen),
    }


URL = "/api/mattermost/lidmaatschappen"


async def test_only_a_manager_of_the_eenheid_links_teams(db_session, boom, nep_mm):
    """A manager elsewhere, or below, has no say here, even when they see it."""
    p = await make_person(db_session, "Leiding Team")
    await grant_role(db_session, p, "unit_manager", boom["team"])
    await _in_mattermost(db_session, p, "u-lt", "t-1")
    async with client_as(db_session, p) as c:
        boven = _body("eenheid", boom["directie"].id, "c-1")
        eigen = _body("eenheid", boom["team"].id, "c-1")
        assert (await c.post(URL, json=boven)).status_code == 403
        params = {k: boven[k] for k in ("scope_type", "scope_id")}
        assert (await c.get(f"{URL}/opties", params=params)).status_code == 403
        assert (await c.post(URL, json=eigen)).status_code == 201


@pytest.mark.parametrize("scope_type", ["eenheid", "samenwerkingsverband"])
async def test_no_one_opens_a_private_channel_they_are_not_in(
    db_session, boom, nep_mm, scope_type
):
    """The bot is in private casus channels; a link must not open those."""
    p = await make_person(db_session, "Leiding Directie")
    await grant_role(db_session, p, "unit_manager", boom["directie"])
    if scope_type == "eenheid":
        scope_id = boom["directie"].id
    else:
        svb = Samenwerkingsverband(naam="Svb X", type="programma")
        db_session.add(svb)
        await db_session.flush()
        scope_id = svb.id
    body = _body(scope_type, scope_id, "c-geheim")
    params = {"scope_type": scope_type, "scope_id": str(scope_id)}
    async with client_as(db_session, p) as c:
        # No linked account: nothing to hand out, not even the team.
        assert (await c.post(URL, json=body)).status_code == 403
        assert (await c.get(f"{URL}/opties", params=params)).json()["teams"] == []

        await _in_mattermost(db_session, p, "u-ld", "t-1")
        assert (await c.post(URL, json=body)).status_code == 403
        opties = (await c.get(f"{URL}/opties", params=params)).json()
        assert [k["channel_id"] for k in opties["kanalen"]] == ["c-1"]

        nep_mm.kanalen.append(("c-geheim", "u-ld"))
        assert (await c.post(URL, json=body)).status_code == 201
        assert (await c.get(URL, params=params)).json()[0]["kanaal_namen"] == [
            "Casus Geheim"
        ]
    ander = await make_person(db_session, "Kijker Naam")
    await grant_role(db_session, ander, "viewer", boom["directie"])
    async with client_as(db_session, ander) as c:
        resp = await c.get(URL, params=params)
    assert resp.json()[0]["kanaal_namen"] == ["Privékanaal"]


async def test_link_refuses_what_the_bot_is_not_in(db_session, boom, nep_mm):
    p = await make_person(db_session, "Beheer Bot")
    await grant_role(db_session, p, "super_admin")
    scope = boom["directie"].id
    async with client_as(db_session, p) as c:
        for body in (
            _body("eenheid", scope, "c-onbekend"),
            _body("eenheid", scope, team="t-onbekend"),
        ):
            assert (await c.post(URL, json=body)).status_code == 422


async def test_sync_for_someone_else_takes_their_manager(db_session, boom, nep_mm):
    nieuw = await make_person(db_session, "Nieuw Sync")
    await place(db_session, nieuw, boom["team"])
    elders = await make_org(db_session, "Directie Elders", "directie")
    leiding = await make_person(db_session, "Leiding Hier")
    await grant_role(db_session, leiding, "unit_manager", boom["directie"])
    vreemd = await make_person(db_session, "Leiding Elders")
    await grant_role(db_session, vreemd, "unit_manager", elders)
    for wie, verwacht in ((vreemd, 403), (leiding, 200)):
        async with client_as(db_session, wie) as c:
            resp = await c.post(f"{URL}/sync/{nieuw.id}")
        assert resp.status_code == verwacht, resp.text


async def test_merging_eenheden_keeps_circles_and_teams(db_session, boom):
    """Both eenheden in one circle and one team: the merge must not trip over
    the unique constraints, and the links move along."""
    doel = boom["directie"].id
    bron = await make_org(db_session, "Directie Bron", "directie")
    kring = Kring(naam="Kring M", slug="kring-m")
    db_session.add(kring)
    await db_session.flush()
    for e in (bron, boom["directie"]):
        db_session.add(KringEenheid(kring_id=kring.id, organisatie_eenheid_id=e.id))
    await _koppel(db_session, bron.id, kanalen=("c-bron",))
    await _koppel(db_session, bron.id, team="t-2")
    await _koppel(db_session, doel, kanalen=("c-doel",))
    await merge_organisatie_eenheden(db_session, bron.id, doel)
    db_session.expire_all()
    eenheden = (await db_session.execute(select(KringEenheid))).scalars().all()
    assert [e.organisatie_eenheid_id for e in eenheden] == [doel]
    rijen = (await db_session.execute(select(MattermostLidmaatschap))).scalars().all()
    assert {(r.scope_id, r.team_id, *r.channel_ids) for r in rijen} == {
        (doel, "t-1", "c-doel"),
        (doel, "t-2", "c-1"),
    }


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


async def _svb(db_session, *, kring=False, kanalen=()):
    svb = Samenwerkingsverband(naam="Svb Toegang", type="programma")
    db_session.add(svb)
    await db_session.flush()
    if kanalen:
        db_session.add(
            MattermostLidmaatschap(
                scope_type="samenwerkingsverband",
                scope_id=svb.id,
                team_id="t-1",
                channel_ids=list(kanalen),
            )
        )
    if kring:
        k = Kring(naam="Kring S", slug="kring-s")
        db_session.add(k)
        await db_session.flush()
        db_session.add(
            KringSamenwerkingsverband(kring_id=k.id, samenwerkingsverband_id=svb.id)
        )
    await db_session.flush()
    return svb


async def _lid(db_session, svb, person, eind=None):
    lid = PersoonSamenwerkingsverband(
        samenwerkingsverband_id=svb.id,
        person_id=person.id,
        start_datum=date(2026, 1, 1),
        eind_datum=eind,
    )
    db_session.add(lid)
    await db_session.flush()
    return lid


@pytest.mark.parametrize("via", ["kanaal", "kring", "niets"])
async def test_no_one_joins_an_svb_to_get_its_access(db_session, boom, nep_mm, via):
    """An editor may change any samenwerkingsverband. When membership opens
    channels or photos, that must not be a way in, for them or anyone else."""
    svb = await _svb(
        db_session,
        kring=via == "kring",
        kanalen=("c-geheim",) if via == "kanaal" else (),
    )
    p = await make_person(db_session, "Redacteur Buiten")
    ander = await make_person(db_session, "Ander Buiten")
    lid = await make_person(db_session, "Lid Binnen")
    await _in_mattermost(db_session, p, "u-rb")
    await _lid(db_session, svb, lid)
    oud = await _lid(db_session, svb, p, eind=date(2026, 2, 1))
    for wie in (p, lid):
        await grant_role(db_session, wie, "editor", boom["team"])
    leden = f"/api/samenwerkingsverbanden/{svb.id}/leden"
    vandaag = date.today().isoformat()
    verwacht = 201 if via == "niets" else 403
    async with client_as(db_session, p) as c:
        for wie in (p, ander):
            body = {"person_id": str(wie.id), "start_datum": vandaag}
            assert (await c.post(leden, json=body)).status_code == verwacht
        # Nor by bringing an ended membership back, but ending stays possible.
        for patch in ({"eind_datum": None}, {"start_datum": "2026-01-02"}):
            resp = await c.put(f"{leden}/{oud.id}", json=patch)
            assert resp.status_code == (200 if via == "niets" else 403)
        resp = await c.put(f"{leden}/{oud.id}", json={"eind_datum": "2026-01-15"})
        assert resp.status_code == 200
        kringen = (await c.get("/api/kringen/mijn")).json()
        await c.post(f"{URL}/sync/mij")
    assert kringen == []
    assert ("c-geheim", "u-rb") not in nep_mm.kanalen
    if via != "niets":
        async with client_as(db_session, lid) as c:
            body = {"person_id": str(ander.id), "start_datum": vandaag}
            assert (await c.post(leden, json=body)).status_code == 201


async def test_saving_a_link_keeps_channels_you_cannot_see(db_session, boom, nep_mm):
    await _koppel(db_session, boom["directie"].id, kanalen=("c-geheim", "c-1"))
    p = await make_person(db_session, "Leiding Bewaart")
    await grant_role(db_session, p, "unit_manager", boom["directie"])
    await _in_mattermost(db_session, p, "u-lb", "t-1")
    async with client_as(db_session, p) as c:
        resp = await c.post(URL, json=_body("eenheid", boom["directie"].id))
        assert resp.json()["channel_ids"] == ["c-geheim"]
        assert resp.json()["kanaal_namen"] == ["Privékanaal"]
        resp = await c.post(
            URL, json=_body("eenheid", boom["directie"].id, "c-1", "c-geheim")
        )
        assert resp.json()["channel_ids"] == ["c-1", "c-geheim"]


async def test_sync_result_hides_private_names_from_the_manager(
    db_session, boom, nep_mm, monkeypatch
):
    async def get_channel(self, channel_id):
        soort = "P" if channel_id == "c-geheim" else "O"
        return {"display_name": f"Kanaal {channel_id}", "type": soort}

    monkeypatch.setattr(nep_mm, "get_channel", get_channel)
    await _koppel(db_session, boom["directie"].id, kanalen=("c-1", "c-geheim"))
    nieuw = await make_person(db_session, "Nieuw Privé")
    await place(db_session, nieuw, boom["team"])
    await _in_mattermost(db_session, nieuw, "u-np")
    leiding = await make_person(db_session, "Leiding Privé")
    await grant_role(db_session, leiding, "unit_manager", boom["directie"])
    async with client_as(db_session, leiding) as c:
        resp = await c.post(f"{URL}/sync/{nieuw.id}")
    assert resp.json()["toegevoegd"] == [
        "Team Een",
        "Team Een / Kanaal c-1",
        "Team Een / Privékanaal",
    ]


async def test_placing_someone_directly_runs_the_sync(db_session, boom, nep_mm):
    await _koppel(db_session, boom["directie"].id)
    nieuw = await make_person(db_session, "Nieuw Direct")
    await _in_mattermost(db_session, nieuw, "u-nd")
    baas = await make_person(db_session, "Baas Direct")
    await grant_role(db_session, baas, "super_admin")
    async with client_as(db_session, baas) as c:
        resp = await c.post(
            f"/api/people/{nieuw.id}/organisaties",
            json={
                "organisatie_eenheid_id": str(boom["team"].id),
                "dienstverband": "in_dienst",
                "start_datum": date.today().isoformat(),
            },
        )
    assert resp.status_code == 201, resp.text
    assert ("c-1", "u-nd") in nep_mm.kanalen
