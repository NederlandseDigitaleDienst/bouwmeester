"""Toegang tot casuswerk: alleen voor wie het initiatief kan zien.

Issues en taken van een casus zijn zo vertrouwelijk als de casus.
Dit bestand bewaakt de regels die daarbij horen:

- Een taak op een casus is buiten het initiatief onvindbaar: 404 op detail,
  wijzigen en verwijderen, en afwezig in elke lijst, ook "mijn taken" en de
  inbox. Wie uit het initiatief gaat, ziet zijn eigen casustaken niet meer.
- Een taak op een casus aanmaken of ernaartoe verplaatsen kan alleen binnen
  een zichtbare casus, ook via een issue.
- Wie een casustaak doet, moet lid zijn van het initiatief (direct of via
  een eenheid). Anders 400, net als bij trekker en teamlid.
- Een subtaak hangt alleen onder een taak die je kunt zien (anders 404, en
  er ontstaat niets), en altijd in dezelfde casus als haar hoofdtaak (anders
  400): geen werk uit casus B onder een taak in casus A.
- Taken aan een node volgen deze regels niet; daar geldt de org-scope.
- Ook elders in Bouwmeester blijft een casustaak binnen het initiatief:
  zoeken, eenheidsoverzicht, persoonssamenvatting, mentions, de takenlijst
  van een node, de chat-tools en meldingen. Buiten het initiatief is het
  antwoord 404, ook als de taak een eenheid heeft die je niet ziet.
- De kandidatenlijst van een initiatief laat zien waarom iemand erbij hoort.
- Naar buiten (#461): de publieke routes geven 404 bij een onbekende slug en
  bij een uitgeschakelde pagina, met dezelfde melding. Het werk om iets naar
  buiten te brengen (klaar om te delen, vrijgeven en intrekken, het verslag)
  is voor een buitenstaander 404. Wat er wel en niet naar buiten gaat, staat
  in test_beantwoorde_vragen.py, test_afgeronde_casussen.py en
  test_onderzoeksverslag.py.

Elders bewaakt, met dezelfde regel:
- de koelkast van een casus (in en uit, 404 buiten het initiatief):
  test_buitenstaander_ziet_geen_koelkast in test_casus_koelkast.py.
"""

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import delete as sa_delete

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.task import Task
from bouwmeester.repositories.lead_column import LeadColumnRepository
from tests.chat_script import chat_doet
from tests.factories import (
    START_INTERN,
    client_as,
    grant_role,
    make_org,
    make_person,
    place,
)

START = START_INTERN


@pytest.fixture
async def initiatief(db_session):
    init = Initiatief(
        id=uuid.uuid4(),
        naam="Regelrecht toegang",
        slug="rr-toegang",
        casussen_enabled=True,
    )
    db_session.add(init)
    await db_session.flush()
    await LeadColumnRepository(db_session).seed_defaults(init.id)
    return init


async def _lid_van(db_session, initiatief_id, person_id, rol="contributor"):
    db_session.add(
        ResourcePermission(
            person_id=person_id,
            resource_type="initiatief",
            resource_id=initiatief_id,
            rol=rol,
        )
    )
    await db_session.flush()


@pytest.fixture
async def werkeenheid(db_session):
    """De eenheid waar iedereen zijn taakrechten van krijgt (rollen zijn
    altijd aan een eenheid gebonden)."""
    return await make_org(db_session, "Werkeenheid")


@pytest.fixture
async def lid(db_session, initiatief, werkeenheid):
    """Teamlid: ziet het initiatief en mag met taken werken."""
    p = await make_person(db_session, "Teamlid")
    await grant_role(db_session, p, "editor", werkeenheid)
    await _lid_van(db_session, initiatief.id, p.id)
    return p


@pytest.fixture
async def buitenstaander(db_session, werkeenheid):
    """Mag met taken werken, maar hoort niet bij het initiatief."""
    p = await make_person(db_session, "Buitenstaander")
    await grant_role(db_session, p, "editor", werkeenheid)
    return p


@pytest.fixture
async def casus(client, db_session, initiatief):
    lead = Lead(
        id=uuid.uuid4(),
        title="Toegangscasus",
        stage="in_the_pocket",
        initiatief_id=initiatief.id,
    )
    db_session.add(lead)
    await db_session.flush()
    resp = await client.post(
        "/api/casussen", json={"lead_id": str(lead.id), "startvoorwaarden": START}
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.fixture
async def taak(client, casus, lid):
    resp = await client.post(
        "/api/tasks",
        json={
            "title": "Casustaak",
            "casus_id": casus["id"],
            "assignee_id": str(lid.id),
        },
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


# ---------------------------------------------------------------------------
# Zien
# ---------------------------------------------------------------------------


async def test_buitenstaander_vindt_casustaak_niet(db_session, buitenstaander, taak):
    tid = taak["id"]
    async with client_as(db_session, buitenstaander) as c:
        assert (await c.get(f"/api/tasks/{tid}")).status_code == 404
        assert (await c.get(f"/api/tasks/{tid}/subtasks")).status_code == 404
        assert (
            await c.put(f"/api/tasks/{tid}", json={"title": "x"})
        ).status_code == 404
        assert (
            await c.put(f"/api/tasks/{tid}/subtasks/reorder", json={"task_ids": []})
        ).status_code == 404
        assert (await c.delete(f"/api/tasks/{tid}")).status_code == 404
    # En hij bestaat nog gewoon.
    async with client_as(db_session, None) as admin:
        assert (await admin.get(f"/api/tasks/{tid}")).status_code == 200


async def test_lid_ziet_casustaak(db_session, lid, taak):
    async with client_as(db_session, lid) as c:
        resp = await c.get(f"/api/tasks/{taak['id']}")
    assert resp.status_code == 200
    assert resp.json()["title"] == "Casustaak"


async def test_casustaak_staat_in_geen_lijst_buiten_het_initiatief(
    client, db_session, buitenstaander, lid, casus, taak
):
    los = await client.post(
        "/api/tasks", json={"title": "Zonder uitvoerder", "casus_id": casus["id"]}
    )
    assert los.status_code == 201
    verborgen = {taak["id"], los.json()["id"]}
    async with client_as(db_session, buitenstaander) as c:
        for url, params in [
            ("/api/tasks", {}),
            ("/api/tasks", {"assignee_id": str(lid.id)}),
            ("/api/tasks/unassigned", {}),
        ]:
            resp = await c.get(url, params=params)
            assert resp.status_code == 200, (url, resp.text)
            assert verborgen.isdisjoint({t["id"] for t in resp.json()}), url
        assert (
            await c.get("/api/tasks", params={"casus_id": casus["id"]})
        ).status_code == 404


async def test_wie_uit_het_initiatief_gaat_ziet_eigen_casustaak_niet_meer(
    db_session, initiatief, lid, taak
):
    async with client_as(db_session, lid) as c:
        assert taak["id"] in {t["id"] for t in (await c.get("/api/tasks/my")).json()}
        inbox = (await c.get("/api/tasks/inbox")).json()
        assert taak["id"] in {i["related_task_id"] for i in inbox["items"]}

    await db_session.execute(
        sa_delete(ResourcePermission).where(
            ResourcePermission.resource_type == "initiatief",
            ResourcePermission.resource_id == initiatief.id,
            ResourcePermission.person_id == lid.id,
        )
    )
    await db_session.flush()

    async with client_as(db_session, lid) as c:
        assert taak["id"] not in {
            t["id"] for t in (await c.get("/api/tasks/my")).json()
        }
        inbox = (await c.get("/api/tasks/inbox")).json()
        assert taak["id"] not in {i["related_task_id"] for i in inbox["items"]}
        assert (await c.get(f"/api/tasks/{taak['id']}")).status_code == 404


# ---------------------------------------------------------------------------
# Aanmaken en verplaatsen
# ---------------------------------------------------------------------------


async def test_buitenstaander_maakt_geen_taak_op_casus(
    client, db_session, buitenstaander, casus
):
    cid = casus["id"]
    issue = await client.post(f"/api/casussen/{cid}/issues", json={"title": "Vraag"})
    assert issue.status_code == 201
    async with client_as(db_session, buitenstaander) as c:
        for anker in [{"casus_id": cid}, {"issue_id": issue.json()["id"]}]:
            resp = await c.post("/api/tasks", json={"title": "Stiekem", **anker})
            assert resp.status_code == 404, (anker, resp.text)


async def test_buitenstaander_verplaatst_nodetaak_niet_naar_casus(
    db_session, buitenstaander, casus, sample_node
):
    async with client_as(db_session, buitenstaander) as c:
        resp = await c.post(
            "/api/tasks", json={"title": "Nodetaak", "node_id": str(sample_node.id)}
        )
        assert resp.status_code == 201, resp.text
        resp = await c.put(
            f"/api/tasks/{resp.json()['id']}", json={"casus_id": casus["id"]}
        )
        assert resp.status_code == 404


# ---------------------------------------------------------------------------
# Wie doet de taak
# ---------------------------------------------------------------------------


async def test_uitvoerder_moet_lid_zijn(db_session, lid, buitenstaander, casus, taak):
    async with client_as(db_session, lid) as c:
        resp = await c.post(
            "/api/tasks",
            json={
                "title": "Voor een vreemde",
                "casus_id": casus["id"],
                "assignee_id": str(buitenstaander.id),
            },
        )
        assert resp.status_code == 400
        assert "geen lid van Regelrecht toegang" in resp.json()["detail"]

        resp = await c.put(
            f"/api/tasks/{taak['id']}", json={"assignee_id": str(buitenstaander.id)}
        )
        assert resp.status_code == 400

        resp = await c.put(f"/api/tasks/{taak['id']}", json={"assignee_id": None})
        assert resp.status_code == 200
        resp = await c.put(
            f"/api/tasks/{taak['id']}", json={"assignee_id": str(lid.id)}
        )
        assert resp.status_code == 200
        assert resp.json()["assignee_id"] == str(lid.id)


async def test_ook_een_beheerder_wijst_geen_buitenstaander_toe(
    client, buitenstaander, casus
):
    resp = await client.post(
        "/api/tasks",
        json={
            "title": "Door admin",
            "casus_id": casus["id"],
            "assignee_id": str(buitenstaander.id),
        },
    )
    assert resp.status_code == 400


async def test_verhuizen_naar_casus_controleert_de_uitvoerder(
    client, buitenstaander, casus, sample_node
):
    """Een nodetaak met een buitenstaander erop mag niet zo een casus in."""
    resp = await client.post(
        "/api/tasks",
        json={
            "title": "Nodetaak",
            "node_id": str(sample_node.id),
            "assignee_id": str(buitenstaander.id),
        },
    )
    assert resp.status_code == 201, resp.text
    resp = await client.put(
        f"/api/tasks/{resp.json()['id']}",
        json={"casus_id": casus["id"], "node_id": None},
    )
    assert resp.status_code == 400
    assert "geen lid" in resp.json()["detail"]


async def test_nodetaak_blijft_vrij(client, buitenstaander, sample_node):
    resp = await client.post(
        "/api/tasks",
        json={
            "title": "Nodetaak",
            "node_id": str(sample_node.id),
            "assignee_id": str(buitenstaander.id),
        },
    )
    assert resp.status_code == 201, resp.text


async def test_lid_via_eenheid_telt_mee(client, db_session, initiatief, casus):
    """Toegang via een gekoppelde eenheid is net zo goed als een directe rol."""
    org = await make_org(db_session, "Directie Toegang")
    collega = await make_person(db_session, "Collega via eenheid")
    await place(db_session, collega, org)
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
        "/api/tasks",
        json={
            "title": "Voor collega",
            "casus_id": casus["id"],
            "assignee_id": str(collega.id),
        },
    )
    assert resp.status_code == 201, resp.text

    resp = await client.get(f"/api/initiatieven/{initiatief.id}/personen")
    assert resp.status_code == 200
    rij = next(p for p in resp.json() if p["id"] == str(collega.id))
    assert rij["rol"] is None
    assert rij["via_eenheden"] == ["Directie Toegang"]


# ---------------------------------------------------------------------------
# Het team zichtbaar
# ---------------------------------------------------------------------------


async def test_personen_toont_wie_erbij_hoort_en_waarom(
    db_session, initiatief, lid, buitenstaander
):
    async with client_as(db_session, lid) as c:
        resp = await c.get(f"/api/initiatieven/{initiatief.id}/personen")
    assert resp.status_code == 200
    rijen = {p["id"]: p for p in resp.json()}
    assert str(lid.id) in rijen
    assert rijen[str(lid.id)]["rol"] == "contributor"
    assert rijen[str(lid.id)]["via_eenheden"] == []
    assert str(buitenstaander.id) not in rijen

    # Zonder enige rol of lidmaatschap: niet gevonden. (Een rol met
    # initiatief:update op een eenheid opent het initiatief wel; dat is
    # bestaand gedrag van GET /initiatieven/{id} en staat hier buiten.)
    vreemde = await make_person(db_session, "Vreemde")
    async with client_as(db_session, vreemde) as c:
        resp = await c.get(f"/api/initiatieven/{initiatief.id}/personen")
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# Subtaken
# ---------------------------------------------------------------------------


async def test_buitenstaander_hangt_geen_subtaak_onder_casustaak(
    db_session, buitenstaander, taak, sample_node
):
    async with client_as(db_session, buitenstaander) as c:
        # Met een eigen node, zodat de route de hoofdtaak echt opzoekt.
        resp = await c.post(
            "/api/tasks",
            json={
                "title": "Stiekem",
                "parent_id": taak["id"],
                "node_id": str(sample_node.id),
            },
        )
        assert resp.status_code == 404, resp.text
        # Ook niet door een eigen taak eronder te hangen.
        eigen = await c.post(
            "/api/tasks", json={"title": "Eigen", "node_id": str(sample_node.id)}
        )
        assert eigen.status_code == 201, eigen.text
        resp = await c.put(
            f"/api/tasks/{eigen.json()['id']}", json={"parent_id": taak["id"]}
        )
        assert resp.status_code == 404, resp.text
    async with client_as(db_session, None) as admin:
        subs = await admin.get(f"/api/tasks/{taak['id']}/subtasks")
    assert subs.json() == []


async def test_casustaak_hangt_onder_geen_andere_taak(
    client, db_session, initiatief, lid, taak
):
    # Een tweede casus in hetzelfde initiatief: het lid ziet ze allebei.
    lead = Lead(
        id=uuid.uuid4(),
        title="Andere casus",
        stage="in_the_pocket",
        initiatief_id=initiatief.id,
    )
    db_session.add(lead)
    await db_session.flush()
    ander = await client.post(
        "/api/casussen", json={"lead_id": str(lead.id), "startvoorwaarden": START}
    )
    assert ander.status_code == 201, ander.text
    andere_casus = ander.json()["id"]

    async with client_as(db_session, lid) as c:
        resp = await c.post(
            "/api/tasks",
            json={"title": "Uit B", "parent_id": taak["id"], "casus_id": andere_casus},
        )
        assert resp.status_code == 400, resp.text
        # Een taak uit casus B kan niet onder een taak in casus A gaan hangen.
        b = await c.post("/api/tasks", json={"title": "In B", "casus_id": andere_casus})
        assert b.status_code == 201, b.text
        resp = await c.put(
            f"/api/tasks/{b.json()['id']}", json={"parent_id": taak["id"]}
        )
        assert resp.status_code == 400, resp.text
        # En een subtaak in de eigen casus ook niet: casustaken hebben er geen.
        sub = await c.post(
            "/api/tasks",
            json={
                "title": "Stap",
                "parent_id": taak["id"],
                "casus_id": taak["casus_id"],
            },
        )
        assert sub.status_code == 400, sub.text


# ---------------------------------------------------------------------------
# Elders in Bouwmeester: zoeken, overzichten, mentions, chat, meldingen
# ---------------------------------------------------------------------------
# Een casustaak heeft meestal geen eenheid. De org-scope laat zo'n taak voor
# iedereen door; deze plekken moeten dus zelf op de casus filteren.


@pytest.fixture
async def geheim(client, casus):
    """Een casustaak zonder eenheid en zonder uitvoerder."""
    resp = await client.post(
        "/api/tasks",
        json={"title": "Geheimtaak Zeldzaamwoord", "casus_id": casus["id"]},
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["organisatie_eenheid_id"] is None
    return resp.json()


async def test_zoeken_vindt_casustaak_alleen_voor_leden(
    db_session, buitenstaander, lid, geheim
):
    params = {"q": "Zeldzaamwoord", "result_types": "task"}
    async with client_as(db_session, buitenstaander) as c:
        resp = await c.get("/api/search", params=params)
    assert resp.status_code == 200, resp.text
    assert geheim["id"] not in {r["id"] for r in resp.json()["results"]}

    async with client_as(db_session, lid) as c:
        resp = await c.get("/api/search", params=params)
    assert geheim["id"] in {r["id"] for r in resp.json()["results"]}


async def test_zoeken_vindt_lead_alleen_voor_wie_het_initiatief_ziet(
    db_session, initiatief, buitenstaander, lid
):
    """Een lead zonder eenheid komt door de org-scope heen; het initiatief
    bepaalt wie hem ziet, ook als er tegelijk op taken wordt gezocht."""
    lead = Lead(
        id=uuid.uuid4(),
        title="Leadzeldzaamwoord",
        stage="inbox",
        initiatief_id=initiatief.id,
    )
    los = Lead(id=uuid.uuid4(), title="Leadzeldzaamwoord los", stage="inbox")
    db_session.add_all([lead, los])
    await db_session.flush()

    async def gevonden(person, **params):
        async with client_as(db_session, person) as c:
            resp = await c.get(
                "/api/search", params={"q": "Leadzeldzaamwoord", **params}
            )
        assert resp.status_code == 200, resp.text
        return {r["id"] for r in resp.json()["results"]}

    for params in ({}, {"result_types": "lead"}):
        # Zonder initiatief: voor iedereen, net als de lijst met leads.
        assert await gevonden(buitenstaander, **params) == {str(los.id)}
        assert await gevonden(lid, **params) == {str(lead.id), str(los.id)}


async def test_eenheidsoverzicht_toont_casustaak_alleen_aan_leden(
    db_session, buitenstaander, lid, werkeenheid, geheim
):
    taak = await db_session.get(Task, uuid.UUID(geheim["id"]))

    async def overzicht(person):
        async with client_as(db_session, person) as c:
            resp = await c.get("/api/tasks/eenheid-overview", params=params)
        assert resp.status_code == 200, resp.text
        return resp.json()

    # Het overzicht van een eenheid is er voor wie er geplaatst is.
    await place(db_session, buitenstaander, werkeenheid)
    await place(db_session, lid, werkeenheid)
    params = {"organisatie_eenheid_id": str(werkeenheid.id)}
    # Zonder eenheid wordt hij op de casus verdeeld, ook voor een lid.
    zonder = await overzicht(lid)
    assert geheim["id"] not in {t["id"] for t in zonder["unassigned_no_unit"]}
    assert zonder["unassigned_no_unit_count"] == len(zonder["unassigned_no_unit"])

    taak.organisatie_eenheid_id = werkeenheid.id
    await db_session.flush()
    buiten = await overzicht(buitenstaander)
    assert geheim["id"] not in {t["id"] for t in buiten["unassigned_no_person"]}
    assert buiten["unassigned_no_person_count"] == len(buiten["unassigned_no_person"])
    binnen = await overzicht(lid)
    rij = next(t for t in binnen["unassigned_no_person"] if t["id"] == geheim["id"])
    assert rij["casus"]["title"] == "Toegangscasus"


async def test_persoonssamenvatting_telt_casustaak_alleen_voor_leden(
    db_session, buitenstaander, lid, taak
):
    async with client_as(db_session, buitenstaander) as c:
        resp = await c.get(f"/api/people/{lid.id}/summary")
    assert resp.status_code == 200, resp.text
    assert resp.json()["open_task_count"] == 0
    assert taak["id"] not in {t["id"] for t in resp.json()["open_tasks"]}

    async with client_as(db_session, lid) as c:
        resp = await c.get(f"/api/people/{lid.id}/summary")
    assert resp.json()["open_task_count"] == 1
    assert taak["id"] in {t["id"] for t in resp.json()["open_tasks"]}


async def test_mentions_tonen_casustaak_alleen_aan_leden(
    client, db_session, buitenstaander, lid, casus, sample_node
):
    # Een casustaak die een node noemt: de node krijgt een terugverwijzing.
    resp = await client.post(
        "/api/tasks",
        json={
            "title": "Noemt de node Zeldzaamwoord",
            "casus_id": casus["id"],
            "description": f"Zie [#Test dossier](node:{sample_node.id})",
        },
    )
    assert resp.status_code == 201, resp.text
    tid = resp.json()["id"]

    zoek = {"q": "Zeldzaamwoord", "types": "task"}
    async with client_as(db_session, buitenstaander) as c:
        gevonden = await c.get("/api/mentions/search", params=zoek)
        refs = await c.get(f"/api/mentions/references/{sample_node.id}")
    assert gevonden.status_code == 200, gevonden.text
    assert tid not in {r["id"] for r in gevonden.json()}
    assert refs.status_code == 200, refs.text
    assert tid not in {r["source_id"] for r in refs.json()}

    async with client_as(db_session, lid) as c:
        gevonden = await c.get("/api/mentions/search", params=zoek)
        refs = await c.get(f"/api/mentions/references/{sample_node.id}")
    assert tid in {r["id"] for r in gevonden.json()}
    assert tid in {r["source_id"] for r in refs.json()}


async def test_taak_hangt_aan_node_of_casus_niet_aan_allebei(
    client, casus, taak, sample_node
):
    vraag = await client.post(
        f"/api/casussen/{casus['id']}/issues", json={"title": "V"}
    )
    for anker in [{"casus_id": casus["id"]}, {"issue_id": vraag.json()["id"]}]:
        resp = await client.post(
            "/api/tasks",
            json={"title": "Beide", "node_id": str(sample_node.id), **anker},
        )
        assert resp.status_code == 422, (anker, resp.text)
        assert "niet aan allebei" in resp.text

    # Een casustaak krijgt er geen node bij.
    resp = await client.put(
        f"/api/tasks/{taak['id']}", json={"node_id": str(sample_node.id)}
    )
    assert resp.status_code == 400
    assert "niet aan allebei" in resp.json()["detail"]

    # Een nodetaak gaat alleen een casus in als de node er tegelijk af gaat.
    node_taak = await client.post(
        "/api/tasks", json={"title": "Nodetaak", "node_id": str(sample_node.id)}
    )
    tid = node_taak.json()["id"]
    resp = await client.put(f"/api/tasks/{tid}", json={"casus_id": casus["id"]})
    assert resp.status_code == 400
    resp = await client.put(
        f"/api/tasks/{tid}", json={"casus_id": casus["id"], "node_id": None}
    )
    assert resp.status_code == 200, resp.text
    assert (resp.json()["casus_id"], resp.json()["node_id"]) == (casus["id"], None)

    # En zonder anker blijft niets over: ook dat geeft een nette 400.
    resp = await client.put(
        f"/api/tasks/{tid}", json={"casus_id": None, "issue_id": None}
    )
    assert resp.status_code == 400


async def test_takenlijst_van_node_toont_casustaak_alleen_aan_leden(
    db_session, buitenstaander, lid, casus, sample_node
):
    """Kan via de API niet meer ontstaan, maar mocht zo'n taak toch bestaan
    (een script, oude data), dan blijft ze binnen het initiatief."""
    from bouwmeester.models.task import Task

    taak = Task(
        title="Op node en casus",
        node_id=sample_node.id,
        casus_id=uuid.UUID(casus["id"]),
    )
    db_session.add(taak)
    await db_session.flush()
    tid = str(taak.id)
    async with client_as(db_session, buitenstaander) as c:
        resp = await c.get(f"/api/nodes/{sample_node.id}/tasks")
    assert resp.status_code == 200, resp.text
    assert tid not in {t["id"] for t in resp.json()}
    async with client_as(db_session, lid) as c:
        resp = await c.get(f"/api/nodes/{sample_node.id}/tasks")
    assert tid in {t["id"] for t in resp.json()}


async def test_casustaak_met_vreemde_eenheid_geeft_404_en_geen_403(
    client, db_session, buitenstaander, taak
):
    """Eerst de casus, dan de org-scope: een 403 zou verraden dat ze bestaat."""
    elders = await make_org(db_session, "Andere eenheid")
    resp = await client.put(
        f"/api/tasks/{taak['id']}",
        json={"organisatie_eenheid_id": str(elders.id)},
    )
    assert resp.status_code == 200, resp.text
    tid = taak["id"]
    async with client_as(db_session, buitenstaander) as c:
        assert (await c.get(f"/api/tasks/{tid}")).status_code == 404
        assert (await c.get(f"/api/tasks/{tid}/subtasks")).status_code == 404
        assert (
            await c.put(f"/api/tasks/{tid}", json={"title": "x"})
        ).status_code == 404
        assert (await c.delete(f"/api/tasks/{tid}")).status_code == 404


async def test_chat_wijzigt_geen_casustaak_buiten_het_initiatief(
    db_session, monkeypatch, buitenstaander, taak, sample_node
):
    from sqlalchemy import func, select

    from bouwmeester.models.task import Task

    action = await chat_doet(
        db_session,
        monkeypatch,
        buitenstaander,
        "update_task",
        {"id": taak["id"]},
        {"title": "Overgenomen", "status": "done"},
    )
    assert action["gelukt"] is False
    # Een subtaak eronder hangen kan ook niet.
    action = await chat_doet(
        db_session,
        monkeypatch,
        buitenstaander,
        "create_task",
        {},
        {"title": "Stiekem", "node_id": str(sample_node.id), "parent_id": taak["id"]},
    )
    assert action["gelukt"] is False

    db_session.expire_all()
    task = await db_session.get(Task, uuid.UUID(taak["id"]))
    assert (task.title, task.status) == ("Casustaak", "open")
    onder = await db_session.scalar(
        select(func.count()).select_from(Task).where(Task.parent_id == task.id)
    )
    assert onder == 0


async def test_chat_hangt_ook_voor_een_lid_niets_onder_een_casustaak(
    db_session, monkeypatch, lid, taak, sample_node
):
    action = await chat_doet(
        db_session,
        monkeypatch,
        lid,
        "create_task",
        {},
        {"title": "Subtaak", "node_id": str(sample_node.id), "parent_id": taak["id"]},
    )
    assert action["gelukt"] is False


async def test_chat_status_van_taak_werkt_de_vraag_bij(
    client, db_session, monkeypatch, lid, casus
):
    """Zoals PUT /api/tasks/{id}: de onderzoeksvraag volgt haar taken."""
    cid = casus["id"]
    vraag = (
        await client.post(f"/api/casussen/{cid}/issues", json={"title": "V"})
    ).json()
    taak = (
        await client.post("/api/tasks", json={"title": "T", "issue_id": vraag["id"]})
    ).json()

    result = await chat_doet(
        db_session,
        monkeypatch,
        lid,
        "update_task",
        {"id": taak["id"]},
        {"status": "in_progress"},
    )
    assert result["gelukt"] is True, result
    vragen = (await client.get(f"/api/casussen/{cid}/issues")).json()
    assert next(v for v in vragen if v["id"] == vraag["id"])["status"] == "in_progress"


async def test_chat_activiteit_vraagt_audit_recht(db_session, buitenstaander, lid):
    """Zelfde recht als /api/activity/feed; het log noemt casus- en vraagtitels."""
    import json

    from bouwmeester.services.chat_service import _execute_read_tool

    for persoon in (buitenstaander, lid):
        result = json.loads(
            await _execute_read_tool(
                "get_recent_activity", {}, db_session, person_id=persoon.id
            )
        )
        assert "error" in result
        assert "activities" not in result


async def test_meldingen_over_casustaak_alleen_voor_leden(
    client, db_session, buitenstaander, lid, casus
):
    """Teammanager en @-vermelding: geen titel naar wie de casus niet ziet."""
    from sqlalchemy import select

    from bouwmeester.models.notification import Notification

    eenheid = await make_org(db_session, "Eenheid met manager")
    await grant_role(db_session, buitenstaander, "unit_manager", eenheid)
    noemt = (
        f"Vraag aan [@Buitenstaander](user:{buitenstaander.id}) "
        f"en [@Teamlid](user:{lid.id})"
    )
    resp = await client.post(
        "/api/tasks",
        json={
            "title": "Met eenheid",
            "casus_id": casus["id"],
            "organisatie_eenheid_id": str(eenheid.id),
            "description": noemt,
        },
    )
    assert resp.status_code == 201, resp.text
    tid = uuid.UUID(resp.json()["id"])
    # Een opmerking op de taak met dezelfde vermeldingen.
    resp = await client.post(f"/api/tasks/{tid}/comments", json={"content": noemt})
    assert resp.status_code == 201, resp.text

    async def meldingen(persoon):
        rows = await db_session.execute(
            select(Notification).where(Notification.person_id == persoon.id)
        )
        return [n for n in rows.scalars().all() if n.related_task_id == tid]

    assert await meldingen(buitenstaander) == []
    assert await meldingen(lid) != []


# ---------------------------------------------------------------------------
# Ronde 2 van de review: schrijven vraagt een rol, ook op vragen en taken
# ---------------------------------------------------------------------------


@pytest.fixture
async def kijker(db_session, initiatief, werkeenheid):
    """Kijker op het initiatief, met taakrechten elders (editor): die
    tellen niet voor een casus."""
    p = await make_person(db_session, "Kijker")
    await grant_role(db_session, p, "editor", werkeenheid)
    await _lid_van(db_session, initiatief.id, p.id, rol="viewer")
    return p


@pytest.fixture
async def bijdrager_zonder_rechten(db_session, initiatief):
    """Bijdrager op het initiatief zonder enige systeemrol (geen task:*)."""
    p = await make_person(db_session, "Bijdrager zonder rol")
    await _lid_van(db_session, initiatief.id, p.id, rol="contributor")
    return p


async def test_kijker_wijzigt_geen_onderzoeksvraag(client, db_session, kijker, casus):
    cid = casus["id"]
    vraag = (
        await client.post(f"/api/casussen/{cid}/issues", json={"title": "V"})
    ).json()
    async with client_as(db_session, kijker) as c:
        assert (await c.get(f"/api/casussen/{cid}/issues")).status_code == 200
        resp = await c.post(f"/api/casussen/{cid}/issues", json={"title": "Stiekem"})
        assert resp.status_code == 403
        resp = await c.put(
            f"/api/casussen/{cid}/issues/{vraag['id']}", json={"title": "x"}
        )
        assert resp.status_code == 403
        resp = await c.put(
            f"/api/casussen/{cid}/issues/reorder", json={"issue_ids": [vraag["id"]]}
        )
        assert resp.status_code == 403
        assert (
            await c.delete(f"/api/casussen/{cid}/issues/{vraag['id']}")
        ).status_code == 403
    vragen = (await client.get(f"/api/casussen/{cid}/issues")).json()
    assert [v["title"] for v in vragen] == ["V"]


async def test_casustaak_verhuist_niet_naar_een_node(client, casus, taak, sample_node):
    resp = await client.put(
        f"/api/tasks/{taak['id']}",
        json={"casus_id": None, "issue_id": None, "node_id": str(sample_node.id)},
    )
    assert resp.status_code == 400
    assert "verhuist niet uit een casus" in resp.json()["detail"]
    resp = await client.get(f"/api/tasks/{taak['id']}")
    assert resp.json()["casus_id"] == casus["id"] and resp.json()["node_id"] is None


async def test_kijker_met_taakrechten_elders_wijzigt_geen_casustaak(
    db_session, kijker, casus, taak
):
    async with client_as(db_session, kijker) as c:
        assert (await c.get(f"/api/tasks/{taak['id']}")).status_code == 200
        resp = await c.post(
            "/api/tasks", json={"title": "Stiekem", "casus_id": casus["id"]}
        )
        assert resp.status_code == 403
        resp = await c.put(f"/api/tasks/{taak['id']}", json={"title": "x"})
        assert resp.status_code == 403
        assert (await c.delete(f"/api/tasks/{taak['id']}")).status_code == 403


async def test_bijdrager_zonder_taakrechten_doet_zijn_werk(
    db_session, bijdrager_zonder_rechten, casus, sample_node
):
    """Op een casus telt de rol op het initiatief, niet task:*; aan een node
    blijft task:create gelden."""
    async with client_as(db_session, bijdrager_zonder_rechten) as c:
        resp = await c.post(
            "/api/tasks", json={"title": "Werk", "casus_id": casus["id"]}
        )
        assert resp.status_code == 201, resp.text
        tid = resp.json()["id"]
        assert (
            await c.put(f"/api/tasks/{tid}", json={"title": "Werk 2"})
        ).status_code == 200
        assert (await c.delete(f"/api/tasks/{tid}")).status_code == 204
        resp = await c.post(
            "/api/tasks", json={"title": "Nodetaak", "node_id": str(sample_node.id)}
        )
        assert resp.status_code == 403


async def test_uitvoerder_werkt_eigen_casustaak_bij_zonder_rol(
    client, db_session, kijker, casus, taak
):
    """Wie de taak doet, mag zijn voortgang bijwerken; verplaatsen, aan een
    ander geven of verwijderen vraagt een rol."""
    tid = taak["id"]
    resp = await client.put(f"/api/tasks/{tid}", json={"assignee_id": str(kijker.id)})
    assert resp.status_code == 200, resp.text
    async with client_as(db_session, kijker) as c:
        resp = await c.put(
            f"/api/tasks/{tid}",
            json={
                "status": "in_progress",
                "description": "Bezig",
                "due_date": "2026-12-01",
            },
        )
        assert resp.status_code == 200, resp.text
        assert (
            await c.put(f"/api/tasks/{tid}", json={"title": "x"})
        ).status_code == 403
        assert (
            await c.put(f"/api/tasks/{tid}", json={"assignee_id": None})
        ).status_code == 403
        assert (await c.delete(f"/api/tasks/{tid}")).status_code == 403


async def _bijlage(client, task_id, naam="notitie.txt"):
    resp = await client.post(
        f"/api/tasks/{task_id}/attachments",
        files={"file": (naam, b"vertrouwelijk", "text/plain")},
    )
    assert resp.status_code == 201, resp.text


def _bestanden(blob_root):
    return [p for p in blob_root.rglob("*") if p.is_file()]


async def test_casus_weg_dan_ook_de_bijlagebestanden(client, casus, taak, blob_root):
    await _bijlage(client, taak["id"])
    assert len(_bestanden(blob_root)) == 1
    assert (await client.delete(f"/api/casussen/{casus['id']}")).status_code == 204
    assert _bestanden(blob_root) == []


async def test_initiatief_weg_dan_ook_de_bijlagebestanden(
    client, initiatief, casus, taak, blob_root
):
    await _bijlage(client, taak["id"])
    assert len(_bestanden(blob_root)) == 1
    assert (
        await client.delete(f"/api/initiatieven/{initiatief.id}")
    ).status_code == 204
    assert _bestanden(blob_root) == []


async def test_hoofdtaak_in_vreemde_casus_en_eenheid_geeft_404(
    client, db_session, buitenstaander, taak, sample_node
):
    elders = await make_org(db_session, "Eenheid elders")
    resp = await client.put(
        f"/api/tasks/{taak['id']}", json={"organisatie_eenheid_id": str(elders.id)}
    )
    assert resp.status_code == 200, resp.text
    async with client_as(db_session, buitenstaander) as c:
        resp = await c.post(
            "/api/tasks",
            json={
                "title": "Sub",
                "parent_id": taak["id"],
                "node_id": str(sample_node.id),
            },
        )
    assert resp.status_code == 404


async def test_chat_volgt_de_rol_op_de_casus(
    client, db_session, monkeypatch, kijker, taak
):
    result = await chat_doet(
        db_session,
        monkeypatch,
        kijker,
        "update_task",
        {"id": taak["id"]},
        {"title": "Via de chat"},
    )
    assert result["gelukt"] is False
    # Als uitvoerder mag de kijker zijn eigen voortgang wel bijwerken.
    resp = await client.put(
        f"/api/tasks/{taak['id']}", json={"assignee_id": str(kijker.id)}
    )
    assert resp.status_code == 200, resp.text
    result = await chat_doet(
        db_session,
        monkeypatch,
        kijker,
        "update_task",
        {"id": taak["id"]},
        {"status": "in_progress"},
    )
    assert result["gelukt"] is True, result


# ---------------------------------------------------------------------------
# Verhuizen tussen casussen
# ---------------------------------------------------------------------------


async def _casus_in(client, db_session, initiatief_id, titel):
    lead = Lead(
        id=uuid.uuid4(),
        title=titel,
        stage="in_the_pocket",
        initiatief_id=initiatief_id,
    )
    db_session.add(lead)
    await db_session.flush()
    resp = await client.post(
        "/api/casussen", json={"lead_id": str(lead.id), "startvoorwaarden": START}
    )
    assert resp.status_code == 201, resp.text
    return resp.json()["id"]


async def test_taak_onder_een_vraag_verhuist_niet_zonder_die_vraag(
    client, db_session, initiatief, casus, lid
):
    """Alleen casus_id wijzigen terwijl de taak onder een vraag hangt: 400.
    Anders blijft ze in de backlog van de oude casus staan."""
    vraag = await client.post(
        f"/api/casussen/{casus['id']}/issues", json={"title": "Vraag in A"}
    )
    assert vraag.status_code == 201, vraag.text
    t = await client.post(
        "/api/tasks", json={"title": "Onder de vraag", "issue_id": vraag.json()["id"]}
    )
    assert t.status_code == 201, t.text
    tid = t.json()["id"]
    andere = await _casus_in(client, db_session, initiatief.id, "Casus B")

    resp = await client.put(f"/api/tasks/{tid}", json={"casus_id": andere})
    assert resp.status_code == 400, resp.text
    na = (await client.get(f"/api/tasks/{tid}")).json()
    assert (na["casus_id"], na["issue_id"]) == (casus["id"], vraag.json()["id"])

    # Met de vraag erbij losgemaakt mag het wel.
    resp = await client.put(
        f"/api/tasks/{tid}", json={"casus_id": andere, "issue_id": None}
    )
    assert resp.status_code == 200, resp.text
    assert (resp.json()["casus_id"], resp.json()["issue_id"]) == (andere, None)


async def test_taak_verhuist_niet_naar_een_ander_initiatief(client, db_session, casus):
    """Ook niet voor wie op beide initiatieven mag schrijven (hier de
    dev-gebruiker, eigenaar van alles). Zonder uitvoerder, zodat niet de
    lidmaatschapsregel de verhuizing tegenhoudt."""
    taak = (
        await client.post(
            "/api/tasks", json={"title": "Zonder uitvoerder", "casus_id": casus["id"]}
        )
    ).json()
    ander = Initiatief(
        id=uuid.uuid4(), naam="Ander", slug="ander-init", casussen_enabled=True
    )
    db_session.add(ander)
    await db_session.flush()
    await LeadColumnRepository(db_session).seed_defaults(ander.id)
    elders = await _casus_in(client, db_session, ander.id, "Casus elders")

    resp = await client.put(f"/api/tasks/{taak['id']}", json={"casus_id": elders})
    assert resp.status_code == 400, resp.text
    resp = await client.get(f"/api/tasks/{taak['id']}")
    assert resp.json()["casus_id"] == casus["id"]


async def test_werktypen_van_casustaken_alleen_voor_leden(
    client, db_session, buitenstaander, lid, casus
):
    resp = await client.post(
        "/api/tasks",
        json={
            "title": "Met werktype",
            "casus_id": casus["id"],
            "work_type": "Geheimwerktype",
        },
    )
    assert resp.status_code == 201, resp.text
    async with client_as(db_session, lid) as c:
        assert "Geheimwerktype" in (await c.get("/api/tasks/work-types")).json()
    async with client_as(db_session, buitenstaander) as c:
        assert "Geheimwerktype" not in (await c.get("/api/tasks/work-types")).json()


# ---------------------------------------------------------------------------
# Naar buiten (#461): de publieke routes en het werk eromheen
# ---------------------------------------------------------------------------


async def test_publieke_routes_onbekende_slug_en_pagina_uit(client, initiatief):
    """Een onbekende slug en een pagina die uit staat geven hetzelfde
    antwoord, zodat niet te zien is welke initiatieven bestaan."""
    assert initiatief.public_page_enabled is False
    verslag = uuid.uuid4()
    antwoorden = []
    for slug in ("bestaat-niet", initiatief.slug):
        pagina = await client.get(f"/api/public/initiatieven/by-slug/{slug}")
        download = await client.get(
            f"/api/public/initiatieven/by-slug/{slug}/verslagen/{verslag}"
        )
        assert pagina.status_code == 404 and download.status_code == 404
        antwoorden.append((pagina.json(), download.json()))
    assert antwoorden[0] == antwoorden[1]


async def test_buitenstaander_vindt_naar_buiten_werk_niet(
    client, db_session, initiatief, casus, buitenstaander
):
    cid = casus["id"]
    vraag = (
        await client.post(f"/api/casussen/{cid}/issues", json={"title": "Vraag"})
    ).json()
    await client.put(
        f"/api/casussen/{cid}/issues/{vraag['id']}", json={"status": "done"}
    )
    los = (
        await client.post(
            f"/api/initiatieven/{initiatief.id}/vragen", json={"title": "Losse vraag"}
        )
    ).json()
    await client.put(
        f"/api/initiatieven/{initiatief.id}/vragen/{los['id']}", json={"status": "done"}
    )
    tekst = {"public_title": "Vraag buiten", "public_answer": "Antwoord buiten"}
    casustekst = {"public_title": "Casus buiten", "public_resultaat": "Resultaat"}
    vraagpaden = [
        f"/api/casussen/{cid}/issues/{vraag['id']}",
        f"/api/initiatieven/{initiatief.id}/vragen/{los['id']}",
    ]

    async with client_as(db_session, buitenstaander) as c:
        resp = await c.get(f"/api/initiatieven/{initiatief.id}/klaar-om-te-delen")
        assert resp.status_code == 404
        for pad in vraagpaden:
            assert (await c.put(f"{pad}/publiek", json=tekst)).status_code == 404
            assert (await c.delete(f"{pad}/publiek")).status_code == 404
            assert (await c.get(f"{pad}/verslag")).status_code == 404
            assert (await c.get(f"{pad}/verslag/download")).status_code == 404
            resp = await c.put(f"{pad}/verslag/openbaar", json={"akkoord": True})
            assert resp.status_code == 404
            assert (await c.delete(f"{pad}/verslag/openbaar")).status_code == 404
        resp = await c.put(f"/api/casussen/{cid}/publiek", json=casustekst)
        assert resp.status_code == 404
        assert (await c.delete(f"/api/casussen/{cid}/publiek")).status_code == 404


# ---------------------------------------------------------------------------
# Een taak onder een vraag zonder casus
# ---------------------------------------------------------------------------
# Zo'n taak heeft geen casus en geen node: casus_id en node_id zijn leeg,
# alleen issue_id is gevuld. Ze volgt het initiatief van de vraag, op elke
# plek waar een casustaak dat ook doet.


@pytest.fixture
async def losse_taak(client, initiatief, lid):
    vraag = await client.post(
        f"/api/initiatieven/{initiatief.id}/vragen", json={"title": "Losse vraag"}
    )
    assert vraag.status_code == 201, vraag.text
    resp = await client.post(
        "/api/tasks",
        json={
            "title": "Losse Zeldzaamwoordtaak",
            "issue_id": vraag.json()["id"],
            "assignee_id": str(lid.id),
        },
    )
    assert resp.status_code == 201, resp.text
    taak = resp.json()
    assert (taak["casus_id"], taak["node_id"]) == (None, None)
    return taak


async def test_taak_onder_losse_vraag_buiten_het_initiatief_onvindbaar(
    db_session, initiatief, buitenstaander, lid, losse_taak
):
    tid = losse_taak["id"]
    async with client_as(db_session, buitenstaander) as c:
        for url in (
            f"/api/tasks/{tid}",
            f"/api/tasks/{tid}/comments",
            f"/api/tasks/{tid}/attachments",
        ):
            assert (await c.get(url)).status_code == 404, url
        assert (
            await c.post(f"/api/tasks/{tid}/comments", json={"content": "Hallo"})
        ).status_code == 404
        assert (
            await c.post(
                f"/api/tasks/{tid}/attachments",
                files={"file": ("n.txt", b"x", "text/plain")},
            )
        ).status_code == 404
        for url, params in [
            ("/api/tasks", {}),
            ("/api/tasks", {"assignee_id": str(lid.id)}),
            ("/api/tasks/unassigned", {}),
        ]:
            resp = await c.get(url, params=params)
            assert resp.status_code == 200, (url, resp.text)
            assert tid not in {t["id"] for t in resp.json()}, url
        zoek = await c.get(
            "/api/search", params={"q": "Zeldzaamwoordtaak", "result_types": "task"}
        )
        assert zoek.status_code == 200, zoek.text
        assert tid not in {r["id"] for r in zoek.json()["results"]}
        backlog = await c.get(
            "/api/casussen/backlog", params={"initiatief_id": str(initiatief.id)}
        )
        assert backlog.status_code == 404

    # Een lid ziet de taak op dezelfde plekken.
    async with client_as(db_session, lid) as c:
        assert (await c.get(f"/api/tasks/{tid}")).status_code == 200
        assert (await c.get(f"/api/tasks/{tid}/comments")).status_code == 200
        assert (await c.get(f"/api/tasks/{tid}/attachments")).status_code == 200
        zoek = await c.get(
            "/api/search", params={"q": "Zeldzaamwoordtaak", "result_types": "task"}
        )
        assert tid in {r["id"] for r in zoek.json()["results"]}
        backlog = (
            await c.get(
                "/api/casussen/backlog", params={"initiatief_id": str(initiatief.id)}
            )
        ).json()
        assert tid in {t["id"] for i in backlog["issues"] for t in i["tasks"]}


async def test_wie_uit_het_initiatief_gaat_ziet_eigen_losse_taak_niet_meer(
    db_session, initiatief, lid, losse_taak
):
    tid = losse_taak["id"]
    async with client_as(db_session, lid) as c:
        assert tid in {t["id"] for t in (await c.get("/api/tasks/my")).json()}
        inbox = (await c.get("/api/tasks/inbox")).json()
        assert tid in {i["related_task_id"] for i in inbox["items"]}

    await db_session.execute(
        sa_delete(ResourcePermission).where(
            ResourcePermission.resource_type == "initiatief",
            ResourcePermission.resource_id == initiatief.id,
            ResourcePermission.person_id == lid.id,
        )
    )
    await db_session.flush()

    async with client_as(db_session, lid) as c:
        assert tid not in {t["id"] for t in (await c.get("/api/tasks/my")).json()}
        inbox = (await c.get("/api/tasks/inbox")).json()
        assert tid not in {i["related_task_id"] for i in inbox["items"]}
        assert (await c.get(f"/api/tasks/{tid}")).status_code == 404


async def test_chat_ziet_en_wijzigt_geen_losse_taak_buiten_het_initiatief(
    db_session, monkeypatch, buitenstaander, lid, losse_taak
):
    import json

    from bouwmeester.models.task import Task
    from bouwmeester.services.chat_service import _execute_read_tool

    tid = losse_taak["id"]

    async def taken_van_lid(persoon):
        result = json.loads(
            await _execute_read_tool(
                "get_tasks_for_person",
                {"person_id": str(lid.id)},
                db_session,
                person_id=persoon.id,
            )
        )
        return {t["id"] for t in result.get("tasks", [])}

    assert tid not in await taken_van_lid(buitenstaander)
    assert tid in await taken_van_lid(lid)

    result = await chat_doet(
        db_session,
        monkeypatch,
        buitenstaander,
        "update_task",
        {"id": tid},
        {"title": "Overgenomen", "status": "done"},
    )
    assert result["gelukt"] is False
    db_session.expire_all()
    task = await db_session.get(Task, uuid.UUID(tid))
    assert (task.title, task.status) == ("Losse Zeldzaamwoordtaak", "open")


async def test_werk_per_persoon_alleen_binnen_het_initiatief(
    db_session, initiatief, lid, buitenstaander, taak
):
    url = f"/api/initiatieven/{initiatief.id}/personen/{lid.id}/werk"
    async with client_as(db_session, lid) as c:
        resp = await c.get(url)
        assert resp.status_code == 200, resp.text
        assert [t["id"] for t in resp.json()["open_taken"]] == [taak["id"]]
    async with client_as(db_session, buitenstaander) as c:
        assert (await c.get(url)).status_code == 404


async def test_werk_per_persoon_volgt_de_org_scope_van_taken(
    client, db_session, initiatief, casus, lid, werkeenheid
):
    """Een taak van een eenheid die je niet ziet, ontbreekt ook in het werk
    van een ander, zoals in de takenlijst van de casus. Je eigen taak zie je."""
    collega = await make_person(db_session, "Collega")
    await grant_role(db_session, collega, "editor", werkeenheid)
    await _lid_van(db_session, initiatief.id, collega.id)
    andere_eenheid = await make_org(db_session, "Andere eenheid")
    resp = await client.post(
        "/api/tasks",
        json={
            "title": "Van een andere eenheid",
            "casus_id": casus["id"],
            "assignee_id": str(lid.id),
            "organisatie_eenheid_id": str(andere_eenheid.id),
        },
    )
    assert resp.status_code == 201, resp.text
    tid = resp.json()["id"]
    url = f"/api/initiatieven/{initiatief.id}/personen/{lid.id}/werk"

    async with client_as(db_session, collega) as c:
        lijst = (await c.get(f"/api/tasks?casus_id={casus['id']}")).json()
        assert tid not in [t["id"] for t in lijst]
        assert tid not in [t["id"] for t in (await c.get(url)).json()["open_taken"]]
    async with client_as(db_session, lid) as c:
        assert tid in [t["id"] for t in (await c.get(url)).json()["open_taken"]]


async def test_werk_van_een_onverbonden_persoon_is_404(
    db_session, initiatief, lid, buitenstaander
):
    """Wie niets met het initiatief heeft, bestaat voor deze route niet: geen
    naam van een willekeurige persoon. Een lid, en wie werk in het initiatief
    draagt, wel."""
    basis = f"/api/initiatieven/{initiatief.id}/personen"
    async with client_as(db_session, lid) as c:
        resp = await c.get(f"{basis}/{buitenstaander.id}/werk")
        assert resp.status_code == 404
        assert "Buitenstaander" not in resp.text
        resp = await c.get(f"{basis}/{lid.id}/werk")
        assert resp.status_code == 200, resp.text
        assert resp.json()["is_lid"] is True

    # Geen lid, wel eigenaar van een lead in dit initiatief: verbonden.
    db_session.add(
        Lead(
            id=uuid.uuid4(),
            title="Lead van een oud-lid",
            stage="in_the_pocket",
            initiatief_id=initiatief.id,
            assignee_id=buitenstaander.id,
        )
    )
    await db_session.flush()
    async with client_as(db_session, lid) as c:
        resp = await c.get(f"{basis}/{buitenstaander.id}/werk")
        assert resp.status_code == 200, resp.text
        werk = resp.json()
        assert werk["is_lid"] is False
        assert [lead["title"] for lead in werk["leads"]] == ["Lead van een oud-lid"]


async def test_dashboardcijfers_tellen_dezelfde_taken_als_mijn_taken(
    db_session, initiatief, lid, taak
):
    """Wie uit het initiatief is, ziet de casustaak niet meer in de lijst; de
    inbox mag hem dan ook niet meer tellen."""
    pad = "/api/notifications/dashboard-stats"
    async with client_as(db_session, lid) as c:
        assert (await c.get(pad)).json()["open_task_count"] == 1

    await db_session.execute(
        sa_delete(ResourcePermission).where(
            ResourcePermission.resource_type == "initiatief",
            ResourcePermission.resource_id == initiatief.id,
            ResourcePermission.person_id == lid.id,
        )
    )
    await db_session.flush()
    async with client_as(db_session, lid) as c:
        assert (await c.get(pad)).json()["open_task_count"] == 0


async def test_eenheidsoverzicht_telt_wie_nog_geplaatst_is_en_wat_te_laat_is(
    db_session, werkeenheid, lid, sample_node
):
    team = await make_org(db_session, "Team", "team", parent=werkeenheid)
    vandaag = date.today()
    db_session.add_all(
        [
            PersonOrganisatieEenheid(
                person_id=lid.id,
                organisatie_eenheid_id=werkeenheid.id,
                start_datum=vandaag - timedelta(days=30),
                eind_datum=vandaag + timedelta(days=30),
            ),
            Task(
                id=uuid.uuid4(),
                title="Te laat",
                status="open",
                organisatie_eenheid_id=team.id,
                assignee_id=lid.id,
                node_id=sample_node.id,
                deadline=vandaag - timedelta(days=1),
            ),
        ]
    )
    await db_session.flush()
    async with client_as(db_session, lid) as c:
        resp = await c.get(
            "/api/tasks/eenheid-overview",
            params={"organisatie_eenheid_id": str(werkeenheid.id)},
        )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    # Een plaatsing met een einddatum in de toekomst loopt nog.
    assert [p["person_id"] for p in data["by_person"]] == [str(lid.id)]
    (sub,) = [s for s in data["by_subeenheid"] if s["eenheid_id"] == str(team.id)]
    assert (sub["open_count"], sub["overdue_count"]) == (1, 1)


async def test_vragen_op_naam_alleen_eigen_open_en_zichtbaar(
    client, db_session, initiatief, lid, buitenstaander
):
    """De Inbox toont je open vragen, tot je het initiatief niet meer ziet."""
    url = f"/api/initiatieven/{initiatief.id}/vragen"
    ids = {}
    for titel, wie in (("Mijn vraag", lid), ("Af", lid), ("Van niemand", None)):
        resp = await client.post(
            url, json={"title": titel, "assignee_id": str(wie.id) if wie else None}
        )
        assert resp.status_code == 201, resp.text
        ids[titel] = resp.json()["id"]
    af = await client.put(f"{url}/{ids['Af']}", json={"status": "done"})
    assert af.status_code == 200, af.text

    async def titels(person, **params) -> list[str]:
        async with client_as(db_session, person) as c:
            resp = await c.get("/api/casussen/vragen-op-naam", params=params)
        assert resp.status_code == 200, resp.text
        return [i["title"] for i in resp.json()]

    assert await titels(lid) == ["Mijn vraag"]
    # Met inlog telt het id van een ander niet.
    assert await titels(buitenstaander, person_id=str(lid.id)) == []

    await db_session.execute(
        sa_delete(ResourcePermission).where(
            ResourcePermission.person_id == lid.id,
            ResourcePermission.resource_id == initiatief.id,
        )
    )
    await db_session.flush()
    assert await titels(lid) == []
