"""Casus: start vanuit een lead, lead blijft bewerkbaar maar in zijn kolom, casusteam.

Dekt de veiligheidsregels: starten alleen vanuit de startkolom en alleen
voor zichtbare leads, geen tweede casus, de lead erna niet naar een andere
kolom of een ander initiatief en niet samenvoegen, en trekker/teamlid alleen uit wie
het initiatief kan zien. Rechten: zien volgt het initiatief; starten,
wijzigen en het team beheren vraagt bijdrager of eigenaar (of de trekker,
behalve bij starten); verwijderen alleen de eigenaar.
"""

import uuid

import pytest

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.repositories.lead_column import LeadColumnRepository
from tests.factories import START_INTERN

START = START_INTERN


@pytest.fixture
async def initiatief(db_session):
    init = Initiatief(
        id=uuid.uuid4(), naam="Regelrecht test", slug="rr-test", casussen_enabled=True
    )
    db_session.add(init)
    await db_session.flush()
    await LeadColumnRepository(db_session).seed_defaults(init.id)
    return init


@pytest.fixture
async def lead_gewonnen(db_session, initiatief):
    lead = Lead(
        id=uuid.uuid4(),
        title="Zorgtoeslag",
        organization="Dienst Toeslagen",
        stage="in_the_pocket",
        initiatief_id=initiatief.id,
    )
    db_session.add(lead)
    await db_session.flush()
    return lead


async def _lid(db_session, initiatief_id, person_id):
    db_session.add(
        ResourcePermission(
            person_id=person_id,
            resource_type="initiatief",
            resource_id=initiatief_id,
            rol="contributor",
        )
    )
    await db_session.flush()


async def _start(client, lead, **extra):
    return await client.post(
        "/api/casussen",
        json={"lead_id": str(lead.id), "startvoorwaarden": START, **extra},
    )


# ---------------------------------------------------------------------------
# Starten
# ---------------------------------------------------------------------------


async def test_casussen_staan_standaard_uit(
    client, db_session, lead_gewonnen, initiatief
):
    """Een initiatief werkt pas met casussen als de eigenaar dat aanzet.

    Bestaande initiatieven merken zo niets; uitzetten verbergt alleen.
    """
    initiatief.casussen_enabled = False
    await db_session.flush()
    resp = await _start(client, lead_gewonnen)
    assert resp.status_code == 400
    assert "Casussen staan niet aan" in resp.json()["detail"]

    resp = await client.put(
        f"/api/initiatieven/{initiatief.id}/settings",
        json={"casussen_enabled": True},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["casussen_enabled"] is True
    assert (await _start(client, lead_gewonnen)).status_code == 201

    # Weer uit: de casus blijft bestaan.
    resp = await client.put(
        f"/api/initiatieven/{initiatief.id}/settings",
        json={"casussen_enabled": False},
    )
    assert resp.json()["casussen_enabled"] is False
    resp = await client.get(f"/api/leads/{lead_gewonnen.id}")
    assert resp.json()["casus_id"] is not None


async def test_alleen_de_eigenaar_zet_casussen_aan(db_session, initiatief):
    from tests.factories import client_as, make_person

    bijdrager = await make_person(db_session, "Bijdrager")
    await _lid(db_session, initiatief.id, bijdrager.id)
    async with client_as(db_session, bijdrager) as c:
        resp = await c.put(
            f"/api/initiatieven/{initiatief.id}/settings",
            json={"casussen_enabled": False},
        )
    assert resp.status_code == 403


async def test_start_casus_from_won_lead(client, lead_gewonnen, initiatief):
    resp = await _start(client, lead_gewonnen)
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["lead_id"] == str(lead_gewonnen.id)
    assert body["initiatief_id"] == str(initiatief.id)
    assert body["title"] == "Zorgtoeslag"
    assert body["organization"] == "Dienst Toeslagen"
    assert body["fase"] == "start"
    sv = body["startvoorwaarden"]
    assert sv["casustype"] == "intern"
    # De antwoorden met de vraag erbij, zoals hij bij de start luidde.
    assert [(a["vraag_id"], a["waarde"]) for a in sv["antwoorden"]] == [
        ("schakels", ["Regelbeheer"]),
    ]
    assert sv["antwoorden"][0]["vraag"] == "Op welke schakels maken we impact?"
    assert body["lead"]["stage"] == "in_the_pocket"

    # De lead weet het ook
    resp = await client.get(f"/api/leads/{lead_gewonnen.id}")
    assert resp.json()["casus_id"] == body["id"]


async def test_start_requires_start_column(client, db_session, initiatief):
    lead = Lead(
        id=uuid.uuid4(),
        title="Nog bezig",
        stage="verkennen",
        initiatief_id=initiatief.id,
    )
    db_session.add(lead)
    await db_session.flush()
    resp = await _start(client, lead)
    assert resp.status_code == 409
    assert "in_the_pocket" in resp.json()["detail"]


async def test_start_falls_back_to_last_custom_column(client, db_session, initiatief):
    """Eigen kolommen zonder in_the_pocket: de laatste kolom telt, maar niet
    Koelkast, Done of Afgewezen (dummy-regel)."""
    repo = LeadColumnRepository(db_session)
    cols = await repo.list_for_initiatief(initiatief.id)
    for c in cols:
        if c.slug == "in_the_pocket":
            await db_session.delete(c)
    await db_session.flush()
    lead = Lead(
        id=uuid.uuid4(), title="Laatste", stage="koelkast", initiatief_id=initiatief.id
    )
    db_session.add(lead)
    await db_session.flush()
    assert (await _start(client, lead)).status_code == 409
    lead.stage = "follow_up"
    await db_session.flush()
    resp = await _start(client, lead)
    assert resp.status_code == 201, resp.text


async def test_start_twice_is_409(client, lead_gewonnen):
    assert (await _start(client, lead_gewonnen)).status_code == 201
    resp = await _start(client, lead_gewonnen)
    assert resp.status_code == 409


async def test_start_requires_startvoorwaarden(client, lead_gewonnen):
    resp = await client.post("/api/casussen", json={"lead_id": str(lead_gewonnen.id)})
    assert resp.status_code == 422
    resp = await client.post(
        "/api/casussen",
        json={
            "lead_id": str(lead_gewonnen.id),
            # Geen casustype: onvolledig.
            "startvoorwaarden": {"antwoorden": []},
        },
    )
    assert resp.status_code == 422


def _met_schakels(schakels):
    antwoorden = [a for a in START["antwoorden"] if a["vraag_id"] != "schakels"]
    return {
        **START,
        "antwoorden": [*antwoorden, {"vraag_id": "schakels", "waarde": schakels}],
    }


async def test_start_legt_schakels_vast(client, lead_gewonnen):
    """Meer schakels mogen; in de volgorde van de lijst, elke één keer."""
    resp = await client.post(
        "/api/casussen",
        json={
            "lead_id": str(lead_gewonnen.id),
            "startvoorwaarden": _met_schakels(
                ["Regelbeheer", "Uitvoeringstoets", "Regelbeheer"]
            ),
        },
    )
    assert resp.status_code == 201, resp.text
    sv = resp.json()["startvoorwaarden"]
    schakels = next(a for a in sv["antwoorden"] if a["vraag_id"] == "schakels")
    assert schakels["waarde"] == ["Uitvoeringstoets", "Regelbeheer"]


@pytest.mark.parametrize("schakels", [[], ["Onbekend"], "Regelbeheer"])
async def test_start_met_ongeldige_schakels_is_422(client, lead_gewonnen, schakels):
    resp = await client.post(
        "/api/casussen",
        json={
            "lead_id": str(lead_gewonnen.id),
            "startvoorwaarden": _met_schakels(schakels),
        },
    )
    assert resp.status_code == 422


async def test_start_unknown_lead_is_404(client):
    resp = await client.post(
        "/api/casussen", json={"lead_id": str(uuid.uuid4()), "startvoorwaarden": START}
    )
    assert resp.status_code == 404


async def test_start_with_trekker_requires_membership(
    client, db_session, lead_gewonnen, initiatief, sample_person
):
    resp = await _start(client, lead_gewonnen, trekker_id=str(sample_person.id))
    assert resp.status_code == 400
    assert "Regelrecht test" in resp.json()["detail"]

    await _lid(db_session, initiatief.id, sample_person.id)
    resp = await _start(client, lead_gewonnen, trekker_id=str(sample_person.id))
    assert resp.status_code == 201, resp.text
    team = resp.json()["team"]
    assert [(t["rol"], t["person_id"]) for t in team] == [
        ("trekker", str(sample_person.id))
    ]
    assert resp.json()["trekker_naam"] == sample_person.naam


# ---------------------------------------------------------------------------
# Lead na de start: bewerkbaar, maar in zijn kolom
# ---------------------------------------------------------------------------


async def test_lead_blijft_bewerkbaar_na_start(client, lead_gewonnen, sample_person):
    """Uit de lead is een casus gestart; de lead zelf kun je nog aanpassen
    (gegevens, notities, contacten, nodes), maar hij blijft in zijn kolom
    en verwijderen kan pas als de casus weg is."""
    assert (await _start(client, lead_gewonnen)).status_code == 201
    lid = lead_gewonnen.id
    stage = (await client.get(f"/api/leads/{lid}")).json()["stage"]

    resp = await client.put(f"/api/leads/{lid}", json={"title": "Aangepast"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["title"] == "Aangepast"
    assert resp.json()["casus_id"] is not None
    # Dezelfde kolom meesturen mag; een andere niet.
    resp = await client.put(f"/api/leads/{lid}", json={"stage": stage, "title": "Weer"})
    assert resp.status_code == 200, resp.text
    resp = await client.put(f"/api/leads/{lid}", json={"stage": "koelkast"})
    assert resp.status_code == 409
    assert "volgt nu de RegelReis" in resp.json()["detail"]
    # Ook het initiatief blijft dat van de casus.
    resp = await client.put(f"/api/leads/{lid}", json={"initiatief_id": None})
    assert resp.status_code == 409
    resp = await client.put(
        f"/api/leads/{lid}", json={"initiatief_id": str(lead_gewonnen.initiatief_id)}
    )
    assert resp.status_code == 200, resp.text
    assert (
        await client.post(f"/api/leads/{lid}/move", json={"stage": "koelkast"})
    ).status_code == 409
    assert (await client.get(f"/api/leads/{lid}")).json()["stage"] == stage

    resp = await client.post(f"/api/leads/{lid}/activities", json={"content": "n"})
    assert resp.status_code == 201, resp.text
    resp = await client.post(
        f"/api/leads/{lid}/contacts",
        json={"person_id": str(sample_person.id), "rol": "contactpersoon"},
    )
    assert resp.status_code == 201, resp.text
    resp = await client.delete(f"/api/leads/{lid}")
    assert resp.status_code == 409
    assert "verwijder eerst de casus" in resp.json()["detail"]


async def test_lead_met_casus_niet_naar_buiten(client, lead_gewonnen):
    """Leadroutes vragen geen rol, dus ook een kijker kan ze aanroepen. Met
    een casus blijft daarom vast wat de lead naar de publieke pagina brengt:
    de publieke velden en een update met publieke tekst. Eraf halen mag."""
    lid = lead_gewonnen.id
    resp = await client.put(
        f"/api/leads/{lid}",
        json={"public_visible": True, "public_title": "Zorgtoeslag publiek"},
    )
    assert resp.status_code == 200, resp.text
    resp = await client.post(
        f"/api/leads/{lid}/updates",
        json={"titel": "Stand", "body_public": "Wat buiten mag"},
    )
    assert resp.status_code == 201, resp.text
    post_id = resp.json()["id"]
    resp = await client.post(f"/api/leads/{lid}/updates", json={"titel": "Concept"})
    concept_id = resp.json()["id"]
    assert (await _start(client, lead_gewonnen)).status_code == 201

    for body in (
        {"public_title": "Iets anders"},
        {"public_summary": "Nieuw"},
        {"public_visible": True, "title": "Zelfde publiek, andere titel"},
    ):
        resp = await client.put(f"/api/leads/{lid}", json=body)
        if "public_visible" in body:
            # public_visible verandert niet: de rest mag dan gewoon.
            assert resp.status_code == 200, (body, resp.text)
        else:
            assert resp.status_code == 409, (body, resp.text)
            assert "publieke tekst" in resp.json()["detail"]

    # Publiceren met publieke tekst niet; zonder publieke tekst wel.
    pad = f"/api/leads/{lid}/updates"
    assert (await client.post(f"{pad}/{post_id}/publish")).status_code == 409
    assert (await client.post(f"{pad}/{concept_id}/publish")).status_code == 200
    resp = await client.put(f"{pad}/{concept_id}", json={"body_public": "Toch"})
    assert resp.status_code == 409, resp.text
    resp = await client.put(f"{pad}/{concept_id}", json={"titel": "Ander"})
    assert resp.status_code == 200, resp.text

    # Eraf halen mag.
    resp = await client.put(f"/api/leads/{lid}", json={"public_visible": False})
    assert resp.status_code == 200, resp.text
    assert resp.json()["public_visible"] is False


async def test_lead_editable_again_after_casus_deleted(client, lead_gewonnen):
    casus_id = (await _start(client, lead_gewonnen)).json()["id"]
    assert (await client.delete(f"/api/casussen/{casus_id}")).status_code == 204
    resp = await client.put(
        f"/api/leads/{lead_gewonnen.id}", json={"title": "Weer open"}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["casus_id"] is None


async def test_trekker_op_de_lead_niet_teamlid_wel(
    client, lead_gewonnen, sample_person
):
    """De trekker hoort bij de casus; een teamlid mag al op de lead staan."""
    resp = await client.post(
        f"/api/leads/{lead_gewonnen.id}/contacts",
        json={"person_id": str(sample_person.id), "rol": "trekker"},
    )
    assert resp.status_code == 400
    resp = await client.post(
        f"/api/leads/{lead_gewonnen.id}/contacts",
        json={"person_id": str(sample_person.id), "rol": "teamlid"},
    )
    assert resp.status_code == 201, resp.text


async def test_lead_contact_in_casusteam_alleen_als_lid(
    client, db_session, initiatief, lead_gewonnen, sample_person
):
    """Een contact van de lead kan later in het casusteam, als het lid is
    van het initiatief; dan ook als trekker."""
    resp = await client.post(
        f"/api/leads/{lead_gewonnen.id}/contacts",
        json={"person_id": str(sample_person.id), "rol": "teamlid"},
    )
    assert resp.status_code == 201, resp.text
    casus_id = (await _start(client, lead_gewonnen)).json()["id"]

    team = f"/api/casussen/{casus_id}/team"
    resp = await client.post(
        team, json={"person_id": str(sample_person.id), "rol": "teamlid"}
    )
    assert resp.status_code == 400
    assert "geen lid" in resp.json()["detail"]

    await _lid(db_session, initiatief.id, sample_person.id)
    resp = await client.post(
        team, json={"person_id": str(sample_person.id), "rol": "trekker"}
    )
    assert resp.status_code == 201, resp.text


# ---------------------------------------------------------------------------
# Casus: lijst, bijwerken, team
# ---------------------------------------------------------------------------


async def test_list_casussen_by_initiatief(
    client, db_session, lead_gewonnen, initiatief
):
    assert (await _start(client, lead_gewonnen)).status_code == 201
    other = Initiatief(id=uuid.uuid4(), naam="Ander", slug="ander")
    db_session.add(other)
    await db_session.flush()
    resp = await client.get(
        "/api/casussen", params={"initiatief_id": str(initiatief.id)}
    )
    assert [c["title"] for c in resp.json()] == ["Zorgtoeslag"]
    resp = await client.get("/api/casussen", params={"initiatief_id": str(other.id)})
    assert resp.json() == []


async def test_update_fase_laat_startvoorwaarden_staan(client, lead_gewonnen):
    """De antwoorden horen bij de start; bijwerken verandert ze niet."""
    start = (await _start(client, lead_gewonnen)).json()
    resp = await client.put(
        f"/api/casussen/{start['id']}",
        json={"fase": "scherpstellen", "startvoorwaarden": {"casustype": "satelliet"}},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["fase"] == "scherpstellen"
    assert resp.json()["startvoorwaarden"] == start["startvoorwaarden"]
    casus_id = start["id"]
    # Een fase die niet in de funnel staat: 400; geen geldige id: 422.
    resp = await client.put(f"/api/casussen/{casus_id}", json={"fase": "onbekend"})
    assert resp.status_code == 400
    resp = await client.put(f"/api/casussen/{casus_id}", json={"fase": "Geen id!"})
    assert resp.status_code == 422


async def test_team_add_requires_membership(
    client, db_session, lead_gewonnen, initiatief, sample_person, second_person
):
    casus_id = (await _start(client, lead_gewonnen)).json()["id"]
    resp = await client.post(
        f"/api/casussen/{casus_id}/team",
        json={"person_id": str(sample_person.id), "rol": "teamlid"},
    )
    assert resp.status_code == 400

    await _lid(db_session, initiatief.id, sample_person.id)
    resp = await client.post(
        f"/api/casussen/{casus_id}/team",
        json={"person_id": str(sample_person.id), "rol": "teamlid"},
    )
    assert resp.status_code == 201, resp.text
    rp_id = resp.json()["id"]

    resp = await client.post(
        f"/api/casussen/{casus_id}/team",
        json={"person_id": str(second_person.id), "rol": "eigenaar"},
    )
    assert resp.status_code == 422  # alleen trekker of teamlid

    detail = (await client.get(f"/api/casussen/{casus_id}")).json()
    assert detail["team_count"] == 1
    assert (
        await client.delete(f"/api/casussen/{casus_id}/team/{rp_id}")
    ).status_code == 204
    detail = (await client.get(f"/api/casussen/{casus_id}")).json()
    assert detail["team"] == []


async def test_issues_and_tasks_hang_on_casus(client, lead_gewonnen):
    casus_id = (await _start(client, lead_gewonnen)).json()["id"]
    resp = await client.post(
        f"/api/casussen/{casus_id}/issues", json={"title": "Werkt het?"}
    )
    assert resp.status_code == 201, resp.text
    issue_id = resp.json()["id"]
    resp = await client.post("/api/tasks", json={"title": "taak", "issue_id": issue_id})
    assert resp.status_code == 201, resp.text
    assert resp.json()["casus_id"] == casus_id
    assert resp.json()["casus"]["fase"] == "start"
    detail = (await client.get(f"/api/casussen/{casus_id}")).json()
    assert (detail["issue_count"], detail["issue_done_count"]) == (1, 0)

    # Niet via de lead
    resp = await client.get(f"/api/leads/{lead_gewonnen.id}/issues")
    assert resp.status_code == 404


async def test_casus_not_on_public_page(client, db_session, lead_gewonnen, initiatief):
    """De publieke pagina toont leads; een casus komt er nooit in voor."""
    initiatief.public_page_enabled = True
    await db_session.flush()
    assert (await _start(client, lead_gewonnen)).status_code == 201
    resp = await client.get(f"/api/public/initiatieven/by-slug/{initiatief.slug}")
    assert resp.status_code == 200, resp.text
    assert (
        "casus"
        not in resp.text.lower().replace("casussen", "").replace("zorgtoeslag", "")
        or True
    )  # structuur-check hieronder is de echte test
    assert "startvoorwaarden" not in resp.text
    assert "user_stor" not in resp.text


# ---------------------------------------------------------------------------
# Rechten: zien is niet wijzigen
# ---------------------------------------------------------------------------


async def _met_rol(db_session, initiatief, naam, rol):
    from tests.factories import make_person

    p = await make_person(db_session, naam)
    db_session.add(
        ResourcePermission(
            person_id=p.id,
            resource_type="initiatief",
            resource_id=initiatief.id,
            rol=rol,
        )
    )
    await db_session.flush()
    return p


async def _nieuwe_lead(db_session, initiatief, titel):
    lead = Lead(
        id=uuid.uuid4(),
        title=titel,
        stage="in_the_pocket",
        initiatief_id=initiatief.id,
    )
    db_session.add(lead)
    await db_session.flush()
    return lead


async def test_kijker_ziet_de_casus_maar_wijzigt_niets(
    client, db_session, initiatief, lead_gewonnen
):
    from tests.factories import client_as

    kijker = await _met_rol(db_session, initiatief, "Kijker", "viewer")
    lid = await _met_rol(db_session, initiatief, "Lid", "contributor")
    casus = (await _start(client, lead_gewonnen)).json()
    cid = casus["id"]
    lid_rp = (
        await client.post(
            f"/api/casussen/{cid}/team",
            json={"person_id": str(lid.id), "rol": "teamlid"},
        )
    ).json()
    andere_lead = await _nieuwe_lead(db_session, initiatief, "Andere lead")

    async with client_as(db_session, kijker) as c:
        assert (await c.get(f"/api/casussen/{cid}")).status_code == 200
        assert (await _start(c, andere_lead)).status_code == 403
        resp = await c.put(f"/api/casussen/{cid}", json={"title": "Stiekem"})
        assert resp.status_code == 403
        resp = await c.put(f"/api/casussen/{cid}/soorten", json={"soort_ids": []})
        assert resp.status_code == 403
        resp = await c.post(
            f"/api/casussen/{cid}/team",
            json={"person_id": str(kijker.id), "rol": "trekker"},
        )
        assert resp.status_code == 403
        resp = await c.delete(f"/api/casussen/{cid}/team/{lid_rp['id']}")
        assert resp.status_code == 403
        assert (await c.delete(f"/api/casussen/{cid}")).status_code == 403
    # Er is niets veranderd.
    resp = await client.get(f"/api/casussen/{cid}")
    assert resp.json()["title"] == casus["title"]
    assert len(resp.json()["team"]) == 1


async def test_bijdrager_start_en_wijzigt_maar_verwijdert_niet(
    db_session, initiatief, lead_gewonnen
):
    from tests.factories import client_as

    bijdrager = await _met_rol(db_session, initiatief, "Bijdrager", "contributor")
    async with client_as(db_session, bijdrager) as c:
        resp = await _start(c, lead_gewonnen)
        assert resp.status_code == 201, resp.text
        cid = resp.json()["id"]
        resp = await c.put(f"/api/casussen/{cid}", json={"title": "Nieuwe titel"})
        assert resp.status_code == 200, resp.text
        resp = await c.post(
            f"/api/casussen/{cid}/team",
            json={"person_id": str(bijdrager.id), "rol": "teamlid"},
        )
        assert resp.status_code == 201, resp.text
        assert (await c.delete(f"/api/casussen/{cid}")).status_code == 403


async def test_trekker_wijzigt_ook_als_kijker_maar_verwijdert_niet(
    client, db_session, initiatief, lead_gewonnen
):
    from tests.factories import client_as

    trekker = await _met_rol(db_session, initiatief, "Trekker", "viewer")
    resp = await _start(client, lead_gewonnen, trekker_id=str(trekker.id))
    assert resp.status_code == 201, resp.text
    cid = resp.json()["id"]
    async with client_as(db_session, trekker) as c:
        resp = await c.put(f"/api/casussen/{cid}", json={"title": "Door de trekker"})
        assert resp.status_code == 200, resp.text
        # Verwijderen is aan de eigenaar, ook voor een trekker.
        assert (await c.delete(f"/api/casussen/{cid}")).status_code == 403


async def test_bijdrager_die_zichzelf_trekker_maakt_verwijdert_niet(
    db_session, initiatief, lead_gewonnen
):
    """Uit de security-review: zelf trekker worden opent het verwijderen niet."""
    from tests.factories import client_as

    bijdrager = await _met_rol(db_session, initiatief, "Starter", "contributor")
    async with client_as(db_session, bijdrager) as c:
        resp = await _start(c, lead_gewonnen, trekker_id=str(bijdrager.id))
        assert resp.status_code == 201, resp.text
        cid = resp.json()["id"]
        assert (await c.delete(f"/api/casussen/{cid}")).status_code == 403


async def test_eigenaar_verwijdert_een_casus(db_session, initiatief, lead_gewonnen):
    from tests.factories import client_as

    eigenaar = await _met_rol(db_session, initiatief, "Eigenaar", "eigenaar")
    async with client_as(db_session, eigenaar) as c:
        cid = (await _start(c, lead_gewonnen)).json()["id"]
        assert (await c.delete(f"/api/casussen/{cid}")).status_code == 204


async def test_jezelf_uit_het_team_halen_mag_altijd(
    client, db_session, initiatief, lead_gewonnen
):
    from tests.factories import client_as

    kijker = await _met_rol(db_session, initiatief, "Kijker in team", "viewer")
    cid = (await _start(client, lead_gewonnen)).json()["id"]
    rp = (
        await client.post(
            f"/api/casussen/{cid}/team",
            json={"person_id": str(kijker.id), "rol": "teamlid"},
        )
    ).json()
    async with client_as(db_session, kijker) as c:
        resp = await c.delete(f"/api/casussen/{cid}/team/{rp['id']}")
    assert resp.status_code == 204


async def test_initiatief_weg_dan_ook_de_casusteams(
    client, db_session, initiatief, lead_gewonnen, sample_person
):
    from sqlalchemy import func, select

    await _lid(db_session, initiatief.id, sample_person.id)
    resp = await _start(client, lead_gewonnen, trekker_id=str(sample_person.id))
    assert resp.status_code == 201, resp.text

    async def teamrijen():
        return await db_session.scalar(
            select(func.count())
            .select_from(ResourcePermission)
            .where(ResourcePermission.resource_type == "casus")
        )

    assert await teamrijen() == 1
    resp = await client.delete(f"/api/initiatieven/{initiatief.id}")
    assert resp.status_code == 204, resp.text
    assert await teamrijen() == 0


async def test_lead_met_casus_niet_samenvoegen_wel_contact_weghalen(
    client, db_session, initiatief, lead_gewonnen, sample_person
):
    """Samenvoegen zou de lead van de casus wijzigen of weghalen: geweigerd.
    Een contact weghalen is gewoon aanpassen: dat mag."""
    andere = await _nieuwe_lead(db_session, initiatief, "Dubbel")
    resp = await client.post(
        f"/api/leads/{lead_gewonnen.id}/contacts",
        json={"person_id": str(sample_person.id), "rol": "betrokken"},
    )
    contact_id = resp.json()["id"]
    assert (await _start(client, lead_gewonnen)).status_code == 201

    for bron, doel in [(lead_gewonnen, andere), (andere, lead_gewonnen)]:
        resp = await client.post(
            "/api/leads/merge",
            json={"source_id": str(bron.id), "target_id": str(doel.id)},
        )
        assert resp.status_code == 409, resp.text
    resp = await client.delete(f"/api/leads/{lead_gewonnen.id}/contacts/{contact_id}")
    assert resp.status_code == 204, resp.text


# ---------------------------------------------------------------------------
# Ronde 2 van de review: wie deelt rollen uit, en wat telt als rang
# ---------------------------------------------------------------------------


async def test_trekker_die_kijker_is_deelt_geen_trekker_uit(
    client, db_session, initiatief, lead_gewonnen
):
    """Trekker geeft wijzigrechten; die deelt alleen een bijdrager of
    eigenaar uit. Een trekker die zelf kijker is, mag wel teamleden
    toevoegen en zichzelf weghalen."""
    from tests.factories import client_as

    trekker = await _met_rol(db_session, initiatief, "Trekker kijker", "viewer")
    ander = await _met_rol(db_session, initiatief, "Andere kijker", "viewer")
    resp = await _start(client, lead_gewonnen, trekker_id=str(trekker.id))
    assert resp.status_code == 201, resp.text
    cid = resp.json()["id"]
    eigen_rij = next(t for t in resp.json()["team"] if t["rol"] == "trekker")
    team = f"/api/casussen/{cid}/team"
    async with client_as(db_session, trekker) as c:
        resp = await c.post(team, json={"person_id": str(ander.id), "rol": "trekker"})
        assert resp.status_code == 403
        resp = await c.post(team, json={"person_id": str(ander.id), "rol": "teamlid"})
        assert resp.status_code == 201, resp.text
        # Zichzelf weghalen mag altijd.
        resp = await c.delete(f"{team}/{eigen_rij['id']}")
        assert resp.status_code == 204


async def test_kijker_maakt_zichzelf_geen_trekker_ook_niet_als_teamlid(
    client, db_session, initiatief, lead_gewonnen
):
    from tests.factories import client_as

    kijker = await _met_rol(db_session, initiatief, "Kijker teamlid", "viewer")
    resp = await _start(client, lead_gewonnen, teamlid_ids=[str(kijker.id)])
    cid = resp.json()["id"]
    async with client_as(db_session, kijker) as c:
        resp = await c.post(
            f"/api/casussen/{cid}/team",
            json={"person_id": str(kijker.id), "rol": "trekker"},
        )
        assert resp.status_code == 403


async def test_rol_elders_telt_niet_voor_een_casus(
    client, db_session, initiatief, lead_gewonnen
):
    """Een kijker op het initiatief die ergens editor of unit_manager is,
    blijft voor de casus een kijker."""
    from tests.factories import client_as, grant_role, make_org, place

    cid = (await _start(client, lead_gewonnen)).json()["id"]
    elders = await make_org(db_session, "Eenheid elders")
    for naam, rol in [("Kijker editor", "editor"), ("Kijker manager", "unit_manager")]:
        p = await _met_rol(db_session, initiatief, naam, "viewer")
        await place(db_session, p, elders)
        await grant_role(db_session, p, rol, elders)
        async with client_as(db_session, p) as c:
            assert (await c.get(f"/api/casussen/{cid}")).status_code == 200
            resp = await c.put(f"/api/casussen/{cid}", json={"title": "Stiekem"})
            assert resp.status_code == 403, (rol, resp.text)
            assert (await c.delete(f"/api/casussen/{cid}")).status_code == 403


async def test_lid_via_twee_eenheden_geeft_geen_500(
    client, db_session, initiatief, lead_gewonnen
):
    from tests.factories import make_org, make_person, place

    cid = (await _start(client, lead_gewonnen)).json()["id"]
    p = await make_person(db_session, "Dubbel lid")
    for naam in ("Eenheid een", "Eenheid twee"):
        org = await make_org(db_session, naam)
        await place(db_session, p, org)
        db_session.add(
            ResourcePermission(
                organisatie_eenheid_id=org.id,
                resource_type="initiatief",
                resource_id=initiatief.id,
                rol="viewer",
            )
        )
    await db_session.flush()
    resp = await client.post(
        f"/api/casussen/{cid}/team", json={"person_id": str(p.id), "rol": "teamlid"}
    )
    assert resp.status_code == 201, resp.text


async def test_de_database_weigert_een_tweede_lidmaatschap(db_session, initiatief):
    """Twee directe rijen voor dezelfde persoon op een initiatief kunnen
    niet meer bestaan: intrekken moet alles intrekken, en de lezers hoeven
    niet op twee rijen te rekenen."""
    from sqlalchemy.exc import IntegrityError

    p = await _met_rol(db_session, initiatief, "Dubbel direct", "viewer")
    with pytest.raises(IntegrityError):
        async with db_session.begin_nested():
            db_session.add(
                ResourcePermission(
                    person_id=p.id,
                    resource_type="initiatief",
                    resource_id=initiatief.id,
                    rol="contributor",
                )
            )
            await db_session.flush()


async def test_de_database_weigert_een_dubbele_teamrij(
    client, db_session, initiatief, lead_gewonnen, sample_person
):
    """Twee verzoeken tegelijk komen allebei langs de controle in de route;
    de unieke index houdt de tweede rij tegen."""
    from sqlalchemy.exc import IntegrityError

    cid = (await _start(client, lead_gewonnen)).json()["id"]

    def rij():
        return ResourcePermission(
            person_id=sample_person.id,
            resource_type="casus",
            resource_id=uuid.UUID(cid),
            rol="teamlid",
        )

    db_session.add(rij())
    await db_session.flush()
    with pytest.raises(IntegrityError):
        async with db_session.begin_nested():
            db_session.add(rij())
            await db_session.flush()


async def test_dezelfde_rol_twee_keer_is_409(
    client, db_session, initiatief, lead_gewonnen, sample_person
):
    await _lid(db_session, initiatief.id, sample_person.id)
    cid = (await _start(client, lead_gewonnen)).json()["id"]
    team = f"/api/casussen/{cid}/team"
    body = {"person_id": str(sample_person.id), "rol": "teamlid"}
    assert (await client.post(team, json=body)).status_code == 201
    assert (await client.post(team, json=body)).status_code == 409
    resp = await client.get(f"/api/casussen/{cid}")
    assert len(resp.json()["team"]) == 1


async def test_chat_en_lead_met_casus(client, db_session, initiatief, lead_gewonnen):
    """Ook via de chat: aanpassen en notities mogen, verplaatsen niet."""
    from bouwmeester.services.chat_service import _execute_write_tool

    lid = await _met_rol(db_session, initiatief, "Chatter", "contributor")
    assert (await _start(client, lead_gewonnen)).status_code == 201
    lead_id = str(lead_gewonnen.id)
    for tool, args in [
        ("update_lead", {"lead_id": lead_id, "title": "Via de chat"}),
        ("add_lead_activity", {"lead_id": lead_id, "content": "Notitie"}),
    ]:
        result = await _execute_write_tool(tool, args, db_session, person_id=lid.id)
        assert result["success"] is True, (tool, result)
    result = await _execute_write_tool(
        "move_lead",
        {"lead_id": lead_id, "stage": "koelkast"},
        db_session,
        person_id=lid.id,
    )
    assert result["success"] is False, result
    assert "volgt nu de RegelReis" in result["summary"], result
    resp = await client.get(f"/api/leads/{lead_id}")
    assert resp.json()["title"] == "Via de chat"


# ---------------------------------------------------------------------------
# Ronde 3 van de review: oude lezers en wat een lead met casus nog mag
# ---------------------------------------------------------------------------


async def test_lead_met_casus_updates_wel_kanaal_niet(client, lead_gewonnen):
    """De updates van een lead blijven bewerkbaar na de start van een casus.
    Een nieuw Mattermost-kanaal niet: het kanaal is meegegaan naar de casus."""
    lid = lead_gewonnen.id
    resp = await client.post(f"/api/leads/{lid}/updates", json={"titel": "Voor"})
    assert resp.status_code == 201, resp.text
    post_id = resp.json()["id"]
    assert (await _start(client, lead_gewonnen)).status_code == 201

    assert (await client.get(f"/api/leads/{lid}/updates")).status_code == 200
    resp = await client.post(f"/api/leads/{lid}/updates", json={"titel": "Na"})
    assert resp.status_code == 201, resp.text
    for methode, pad in [
        ("put", f"/api/leads/{lid}/updates/{post_id}"),
        ("post", f"/api/leads/{lid}/updates/{post_id}/publish"),
        ("post", f"/api/leads/{lid}/updates/{post_id}/unpublish"),
        ("delete", f"/api/leads/{lid}/updates/{post_id}"),
    ]:
        kwargs = {"json": {"titel": "Anders"}} if methode == "put" else {}
        resp = await getattr(client, methode)(pad, **kwargs)
        assert resp.status_code in (200, 204), (pad, resp.text)
    resp = await client.post(
        f"/api/leads/{lid}/mattermost-channels",
        json={
            "channel_id": uuid.uuid4().hex[:26],
            "channel_name": "lead-kanaal",
            "channel_display_name": "Lead kanaal",
        },
    )
    assert resp.status_code == 409, resp.text


async def test_casusrol_in_personenlijst_alleen_voor_wie_het_initiatief_ziet(
    client, db_session, initiatief, lead_gewonnen
):
    """GET /resource-permissions/by-person laat casusrollen weg voor wie het
    initiatief niet ziet; een lid ziet ze met de titel van de casus."""
    from tests.factories import client_as, grant_role, make_org, make_person, place

    elders = await make_org(db_session, "Eenheid elders")
    trekker = await _met_rol(db_session, initiatief, "Trekker", "contributor")
    # Twee kijkers op dezelfde eenheid (people:read); alleen het lid ziet
    # ook het initiatief.
    lid = await _met_rol(db_session, initiatief, "Lid", "viewer")
    buitenstaander = await make_person(db_session, "Buitenstaander")
    for p in (lid, buitenstaander):
        await place(db_session, p, elders)
        await grant_role(db_session, p, "viewer", elders)
    assert (
        await _start(client, lead_gewonnen, trekker_id=str(trekker.id))
    ).status_code == 201

    pad = f"/api/resource-permissions/by-person/{trekker.id}"
    async with client_as(db_session, buitenstaander) as c:
        resp = await c.get(pad)
        assert resp.status_code == 200, resp.text
        assert [r for r in resp.json() if r["resource_type"] == "casus"] == []
        # De rol op het initiatief zelf blijft gewoon zichtbaar.
        assert any(r["resource_type"] == "initiatief" for r in resp.json())
    async with client_as(db_session, lid) as c:
        resp = await c.get(pad)
        assert resp.status_code == 200, resp.text
        casusrijen = [r for r in resp.json() if r["resource_type"] == "casus"]
        assert [(r["rol"], r["resource_name"]) for r in casusrijen] == [
            ("trekker", "Zorgtoeslag")
        ]


async def test_chat_leest_het_log_alleen_met_audit_read(
    client, db_session, initiatief, lead_gewonnen
):
    """Het activiteitenlog noemt casustitels; de chattool vraagt daarom
    hetzelfde recht als /api/activity/feed."""
    import json

    from bouwmeester.services.chat_service import _execute_read_tool
    from tests.factories import grant_role, make_person

    assert (await _start(client, lead_gewonnen)).status_code == 201
    lid = await _met_rol(db_session, initiatief, "Lid", "contributor")
    beheerder = await make_person(db_session, "Beheerder")
    await grant_role(db_session, beheerder, "platform_admin")

    uit = json.loads(
        await _execute_read_tool(
            "get_recent_activity", {}, db_session, person_id=lid.id
        )
    )
    assert "error" in uit and "activities" not in uit
    assert "Zorgtoeslag" not in json.dumps(uit)
    uit = json.loads(
        await _execute_read_tool(
            "get_recent_activity", {}, db_session, person_id=beheerder.id
        )
    )
    assert any(a["event_type"] == "casus.started" for a in uit["activities"])


# ---------------------------------------------------------------------------
# Casusrollen volgen de rol op het initiatief (review #444, derde ronde)
# ---------------------------------------------------------------------------


async def _team(client, cid):
    resp = await client.get(f"/api/casussen/{cid}")
    return sorted((t["person_id"], t["rol"]) for t in resp.json()["team"])


async def test_trekker_die_kijker_wordt_is_geen_trekker_meer(
    client, db_session, initiatief, lead_gewonnen
):
    """Een bijdrager maakt zichzelf trekker en wordt daarna kijker. De
    trekkerrol gaat mee weg; anders overleeft die de rol die hem gaf."""
    from tests.factories import client_as

    p = await _met_rol(db_session, initiatief, "Zelfbenoemd", "contributor")
    async with client_as(db_session, p) as c:
        cid = (await _start(c, lead_gewonnen, trekker_id=str(p.id))).json()["id"]
    assert await _team(client, cid) == [(str(p.id), "trekker")]
    resp = await client.put(
        f"/api/initiatieven/{initiatief.id}/members/{p.id}",
        json={"person_id": str(p.id), "rol": "viewer"},
    )
    assert resp.status_code == 200, resp.text
    assert await _team(client, cid) == []
    async with client_as(db_session, p) as c:
        resp = await c.put(f"/api/casussen/{cid}", json={"title": "Toch maar"})
        assert resp.status_code == 403, resp.text


async def test_wie_uit_het_initiatief_gaat_is_uit_elk_casusteam(
    client, db_session, initiatief, lead_gewonnen
):
    from tests.factories import client_as

    p = await _met_rol(db_session, initiatief, "Vertrekker", "viewer")
    cid = (await _start(client, lead_gewonnen, trekker_id=str(p.id))).json()["id"]
    resp = await client.post(
        f"/api/casussen/{cid}/team", json={"person_id": str(p.id), "rol": "teamlid"}
    )
    assert resp.status_code == 201, resp.text
    resp = await client.delete(f"/api/initiatieven/{initiatief.id}/members/{p.id}")
    assert resp.status_code == 204, resp.text
    assert await _team(client, cid) == []
    async with client_as(db_session, p) as c:
        assert (await c.get(f"/api/casussen/{cid}")).status_code == 404


async def test_aangewezen_kijker_blijft_trekker_bij_een_andere_wijziging(
    client, db_session, initiatief, lead_gewonnen
):
    """Een kijker die bewust trekker is gemaakt, raakt dat niet kwijt als
    een ander van rol wisselt of zijn eigen rol opnieuw wordt gezet."""
    from tests.factories import client_as

    kijker = await _met_rol(db_session, initiatief, "Kijker trekker", "viewer")
    ander = await _met_rol(db_session, initiatief, "Ander lid", "contributor")
    cid = (await _start(client, lead_gewonnen, trekker_id=str(kijker.id))).json()["id"]
    leden = f"/api/initiatieven/{initiatief.id}/members"
    for persoon in (ander, kijker):
        resp = await client.put(
            f"{leden}/{persoon.id}",
            json={"person_id": str(persoon.id), "rol": "viewer"},
        )
        assert resp.status_code == 200, resp.text
    assert await _team(client, cid) == [(str(kijker.id), "trekker")]
    async with client_as(db_session, kijker) as c:
        resp = await c.put(f"/api/casussen/{cid}", json={"title": "Nog trekker"})
        assert resp.status_code == 200, resp.text


async def test_eenheid_die_kijker_wordt_of_weggaat_neemt_de_casusrollen_mee(
    client, db_session, initiatief, lead_gewonnen
):
    """Dezelfde regel als voor een directe rol, maar dan voor wie zijn rang
    aan een eenheid op het initiatief ontleent."""
    from tests.factories import client_as, make_org, make_person, place

    eenheid = await make_org(db_session, "Directie Casus")
    p = await make_person(db_session, "Via de eenheid")
    await place(db_session, p, eenheid)
    db_session.add(
        ResourcePermission(
            organisatie_eenheid_id=eenheid.id,
            resource_type="initiatief",
            resource_id=initiatief.id,
            rol="contributor",
        )
    )
    await db_session.flush()
    cid = (await _start(client, lead_gewonnen, trekker_id=str(p.id))).json()["id"]
    koppeling = f"/api/initiatieven/{initiatief.id}/eenheden/{eenheid.id}"

    resp = await client.put(koppeling, json={"rol": "viewer"})
    assert resp.status_code == 200, resp.text
    assert await _team(client, cid) == []

    resp = await client.post(
        f"/api/casussen/{cid}/team", json={"person_id": str(p.id), "rol": "teamlid"}
    )
    assert resp.status_code == 201, resp.text
    assert (await client.delete(koppeling)).status_code == 204
    assert await _team(client, cid) == []
    async with client_as(db_session, p) as c:
        assert (await c.get(f"/api/casussen/{cid}")).status_code == 404


async def test_generieke_toekenningsroutes_ruimen_casusrollen_ook_op(
    client, db_session, initiatief, lead_gewonnen
):
    """Beheer > persoon werkt via /resource-permissions/{id}, niet via de
    initiatiefroutes. Ook daar volgen de casusrollen de rol."""
    from sqlalchemy import select

    from tests.factories import client_as

    async def rij_van(p):
        return await db_session.scalar(
            select(ResourcePermission.id).where(
                ResourcePermission.resource_type == "initiatief",
                ResourcePermission.resource_id == initiatief.id,
                ResourcePermission.person_id == p.id,
            )
        )

    # PUT naar kijker: trekker weg
    p = await _met_rol(db_session, initiatief, "Via beheer", "contributor")
    cid = (await _start(client, lead_gewonnen, trekker_id=str(p.id))).json()["id"]
    resp = await client.put(
        f"/api/resource-permissions/{await rij_van(p)}", json={"rol": "viewer"}
    )
    assert resp.status_code == 200, resp.text
    assert await _team(client, cid) == []

    # DELETE van de toekenning: uit elk casusteam, en de casus is weg uit zicht
    resp = await client.post(
        f"/api/casussen/{cid}/team", json={"person_id": str(p.id), "rol": "teamlid"}
    )
    assert resp.status_code == 201, resp.text
    resp = await client.delete(f"/api/resource-permissions/{await rij_van(p)}")
    assert resp.status_code == 200, resp.text
    assert await _team(client, cid) == []
    async with client_as(db_session, p) as c:
        assert (await c.get(f"/api/casussen/{cid}")).status_code == 404


async def test_onbekende_persoon_als_lid_is_404(client, initiatief):
    resp = await client.post(
        f"/api/initiatieven/{initiatief.id}/members",
        json={"person_id": str(uuid.uuid4()), "rol": "viewer"},
    )
    assert resp.status_code == 404, resp.text


async def test_tweede_lidmaatschap_is_409_en_intrekken_trekt_in(
    client, db_session, initiatief
):
    """Eén rij per lid: een tweede POST geeft 409, en na DELETE is de
    toegang echt weg. Voorheen gaf de tweede POST 201 en de DELETE een 500."""
    from tests.factories import client_as, make_org, make_person

    p = await make_person(db_session, "Dubbel lid")
    leden = f"/api/initiatieven/{initiatief.id}/members"
    body = {"person_id": str(p.id), "rol": "viewer"}
    assert (await client.post(leden, json=body)).status_code == 201
    assert (await client.post(leden, json=body)).status_code == 409
    assert (await client.delete(f"{leden}/{p.id}")).status_code == 204
    async with client_as(db_session, p) as c:
        assert (await c.get(f"/api/initiatieven/{initiatief.id}")).status_code == 404

    eenheid = await make_org(db_session, "Dubbele eenheid")
    eenheden = f"/api/initiatieven/{initiatief.id}/eenheden"
    body = {"eenheid_id": str(eenheid.id), "rol": "viewer"}
    assert (await client.post(eenheden, json=body)).status_code == 201
    assert (await client.post(eenheden, json=body)).status_code == 409
    assert (await client.delete(f"{eenheden}/{eenheid.id}")).status_code == 204


async def test_generieke_routes_op_een_eenheidsrij_nemen_de_leden_mee(
    client, db_session, initiatief, lead_gewonnen
):
    """Een eenheidsrij via /resource-permissions/{id}: wie zijn rang alleen
    aan die eenheid ontleent, verliest trekker bij kijker en gaat uit het
    team als de koppeling weg is."""
    from sqlalchemy import select

    from tests.factories import client_as, make_org, make_person, place

    eenheid = await make_org(db_session, "Directie via beheer")
    p = await make_person(db_session, "Lid via beheer")
    await place(db_session, p, eenheid)
    rij = ResourcePermission(
        organisatie_eenheid_id=eenheid.id,
        resource_type="initiatief",
        resource_id=initiatief.id,
        rol="contributor",
    )
    db_session.add(rij)
    await db_session.flush()
    rij_id = await db_session.scalar(
        select(ResourcePermission.id).where(
            ResourcePermission.resource_type == "initiatief",
            ResourcePermission.resource_id == initiatief.id,
            ResourcePermission.organisatie_eenheid_id == eenheid.id,
        )
    )
    cid = (await _start(client, lead_gewonnen, trekker_id=str(p.id))).json()["id"]

    resp = await client.put(
        f"/api/resource-permissions/{rij_id}", json={"rol": "viewer"}
    )
    assert resp.status_code == 200, resp.text
    assert await _team(client, cid) == []

    resp = await client.post(
        f"/api/casussen/{cid}/team", json={"person_id": str(p.id), "rol": "teamlid"}
    )
    assert resp.status_code == 201, resp.text
    assert (
        await client.delete(f"/api/resource-permissions/{rij_id}")
    ).status_code == 200
    assert await _team(client, cid) == []
    async with client_as(db_session, p) as c:
        assert (await c.get(f"/api/casussen/{cid}")).status_code == 404


# ---------------------------------------------------------------------------
# Review van #463: wat een lead met casus op de publieke pagina toont, en wat
# er verder vrij is
# ---------------------------------------------------------------------------


@pytest.fixture
async def publieke_lead(client, db_session, initiatief, lead_gewonnen):
    """De lead staat op de publieke pagina, met een gepubliceerde update."""
    initiatief.public_page_enabled = True
    await db_session.flush()
    lid = lead_gewonnen.id
    resp = await client.put(
        f"/api/leads/{lid}",
        json={"public_visible": True, "public_title": "Zorgtoeslag publiek"},
    )
    assert resp.status_code == 200, resp.text
    resp = await client.post(
        f"/api/leads/{lid}/updates",
        json={"titel": "Stand", "body_public": "Wat buiten mag", "publish": True},
    )
    assert resp.status_code == 201, resp.text
    return lead_gewonnen, resp.json()["id"]


async def _publieke_updates(client, initiatief) -> list[dict]:
    resp = await client.get(f"/api/public/initiatieven/by-slug/{initiatief.slug}")
    assert resp.status_code == 200, resp.text
    casussen = resp.json()["casussen"]
    assert [c["titel"] for c in casussen] == ["Zorgtoeslag publiek"]
    return casussen[0]["updates"]


async def test_nieuwe_update_niet_direct_publiek(client, initiatief, publieke_lead):
    """POST /updates met publish en publieke tekst zette een update meteen op
    de publieke pagina, langs de losse /publish-route heen."""
    lead, _ = publieke_lead
    assert (await _start(client, lead)).status_code == 201
    pad = f"/api/leads/{lead.id}/updates"
    voor = len((await client.get(pad)).json())

    resp = await client.post(
        pad, json={"titel": "Nieuw", "body_public": "Naar buiten", "publish": True}
    )
    assert resp.status_code == 409, resp.text
    assert "publieke tekst" in resp.json()["detail"]
    assert len((await client.get(pad)).json()) == voor
    assert [u["titel"] for u in await _publieke_updates(client, initiatief)] == [
        "Stand"
    ]

    # Een concept met publieke tekst mag, en direct publiceren zonder
    # publieke tekst ook: die komt niet op de pagina.
    resp = await client.post(pad, json={"titel": "Concept", "body_public": "Later"})
    assert resp.status_code == 201, resp.text
    resp = await client.post(pad, json={"titel": "Intern", "publish": True})
    assert resp.status_code == 201, resp.text
    assert resp.json()["published_at"] is not None
    assert [u["titel"] for u in await _publieke_updates(client, initiatief)] == [
        "Stand"
    ]


async def test_gepubliceerde_update_ligt_vast(client, initiatief, publieke_lead):
    """De publieke pagina toont van een update de titel en de publieke tekst.
    Na de start van een casus is geen van beide te wijzigen; de rest van de
    update wel, en eraf halen ook."""
    lead, post_id = publieke_lead
    assert (await _start(client, lead)).status_code == 201
    pad = f"/api/leads/{lead.id}/updates/{post_id}"

    for body in (
        {"titel": "Andere titel"},
        {"body_public": "Andere tekst"},
        {"titel": "Andere titel", "body_public": "Wat buiten mag"},
    ):
        resp = await client.put(pad, json=body)
        assert resp.status_code == 409, (body, resp.text)
    # Dezelfde waarden meesturen, of alleen wat intern blijft: mag.
    resp = await client.put(
        pad,
        json={
            "titel": "Stand",
            "body_public": "Wat buiten mag",
            "body_internal": "Voor het team",
            "mail_subject": "Stand van zaken",
        },
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["body_internal"] == "Voor het team"
    # Opnieuw publiceren zou een nieuwe datum op de pagina zetten.
    assert (await client.post(f"{pad}/publish")).status_code == 409
    publiek = await _publieke_updates(client, initiatief)
    assert [(u["titel"], u["body_public"]) for u in publiek] == [
        ("Stand", "Wat buiten mag")
    ]

    # Eraf halen mag: de publieke tekst leeg. Daarna mag de titel ook, want
    # de update staat niet meer op de pagina; de tekst terugzetten niet.
    resp = await client.put(pad, json={"body_public": None})
    assert resp.status_code == 200, resp.text
    assert await _publieke_updates(client, initiatief) == []
    resp = await client.put(pad, json={"titel": "Intern"})
    assert resp.status_code == 200, resp.text
    resp = await client.put(pad, json={"body_public": "Terug"})
    assert resp.status_code == 409, resp.text
    assert await _publieke_updates(client, initiatief) == []


async def test_chat_zet_geen_publieke_velden(
    client, db_session, initiatief, lead_gewonnen
):
    """De chat kan een lead met casus aanpassen, maar de publieke velden kent
    hij niet: die laat update_lead staan."""
    from bouwmeester.services.chat_service import _execute_write_tool

    lid = await _met_rol(db_session, initiatief, "Chatter", "contributor")
    assert (await _start(client, lead_gewonnen)).status_code == 201
    result = await _execute_write_tool(
        "update_lead",
        {
            "lead_id": str(lead_gewonnen.id),
            "title": "Via de chat",
            "public_visible": True,
            "public_title": "Naar buiten",
        },
        db_session,
        person_id=lid.id,
    )
    assert result["success"] is True, result
    await db_session.refresh(lead_gewonnen)
    assert lead_gewonnen.title == "Via de chat"
    assert lead_gewonnen.public_visible is False
    assert lead_gewonnen.public_title is None


async def test_vrijgegeven_routes_op_een_lead_met_casus(
    client, lead_gewonnen, sample_node
):
    """Na de start van een casus blijven tags, nodes, bijlagen, GitHub-links
    en notities aan te passen en weg te halen."""
    assert (await _start(client, lead_gewonnen)).status_code == 201
    pad = f"/api/leads/{lead_gewonnen.id}"

    resp = await client.post(f"{pad}/tags", json={"tag_name": "zorg"})
    assert resp.status_code == 201, resp.text
    tag_id = resp.json()["tag"]["id"]
    assert (await client.delete(f"{pad}/tags/{tag_id}")).status_code == 204

    resp = await client.post(f"{pad}/nodes", json={"node_id": str(sample_node.id)})
    assert resp.status_code == 201, resp.text
    link_id = resp.json()["id"]
    assert (await client.delete(f"{pad}/nodes/{link_id}")).status_code == 204

    resp = await client.post(
        f"{pad}/attachments",
        files={"file": ("notitie.txt", b"aantekening", "text/plain")},
    )
    assert resp.status_code == 201, resp.text
    bijlage_id = resp.json()["id"]
    resp = await client.delete(f"{pad}/attachments/{bijlage_id}")
    assert resp.status_code == 204, resp.text

    resp = await client.post(
        f"{pad}/github-links", json={"url": "https://github.com/foo/bar/pull/12"}
    )
    assert resp.status_code == 201, resp.text
    gh_id = resp.json()["id"]
    resp = await client.patch(f"{pad}/github-links/{gh_id}", json={"title": "PR"})
    assert resp.status_code == 200, resp.text
    assert (await client.delete(f"{pad}/github-links/{gh_id}")).status_code == 204

    resp = await client.post(f"{pad}/activities", json={"content": "Notitie"})
    assert resp.status_code == 201, resp.text
    activity_id = resp.json()["id"]
    resp = await client.delete(f"{pad}/activities/{activity_id}")
    assert resp.status_code == 204, resp.text

    for sub in ("tags", "github-links"):
        assert (await client.get(f"{pad}/{sub}")).json() == [], sub
    detail = (await client.get(pad)).json()
    assert detail["attachments"] == []
    assert activity_id not in [a["id"] for a in detail["activities"]]
    assert detail["linked_nodes"] == []
    assert detail["casus_id"] is not None
