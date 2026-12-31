"""Het leadbord volgt de RegelReis.

Dekt:
- casus in de koelkast, afgewezen of in de laatste fase: de lead gaat naar
  Koelkast, Afgewezen of Done, met wie en waarom; en weer terug;
- een lead met een casus verplaatsen of zijn toelichting wijzigen: 409 met
  uitleg;
- afwijzen: reden en wie verplicht, fase staat vast, heropenen, uit de
  koelkast, een vrijgegeven casus gaat terug naar binnen;
- een lead zonder casus: toelichting bij Koelkast en Afgewezen, weg bij een
  andere kolom;
- zonder casus zet niemand een lead zelf in Done, en een casus weghalen haalt
  de lead uit Done;
- een ontbrekende kolom en een andere funnel;
- de kolommen komen er bij het aanzetten van casussen;
- een lead die vanzelf in Done komt, wordt daar niet openbaar van;
- een kolom verwijderen houdt zich aan dezelfde regels;
- een lead gaat niet naar een initiatief dat je niet ziet (403);
- een kijker wijst niets af (403), een buitenstaander ziet niets (404).
"""

import uuid
from datetime import date, timedelta

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.repositories.lead_column import LeadColumnRepository
from tests.factories import START_INTERN, client_as, make_person

LATER = (date.today() + timedelta(days=30)).isoformat()
KOELKAST = {"reden": "Geen tijd", "door": "organisatie", "verwacht_terug": LATER}
AFWIJZING = {"reden": "Past niet bij de focus", "door": "ons"}


@pytest.fixture
async def initiatief(db_session):
    init = Initiatief(
        id=uuid.uuid4(), naam="Borden", slug="rr-borden", casussen_enabled=True
    )
    db_session.add(init)
    await db_session.flush()
    repo = LeadColumnRepository(db_session)
    await repo.seed_defaults(init.id)
    await repo.voeg_casuskolommen_toe(init.id)
    return init


async def _lead(db_session, initiatief, stage="in_the_pocket"):
    lead = Lead(id=uuid.uuid4(), title="Lead", stage=stage, initiatief_id=initiatief.id)
    db_session.add(lead)
    await db_session.flush()
    return lead


@pytest.fixture
async def casus(client, db_session, initiatief):
    lead = await _lead(db_session, initiatief)
    resp = await client.post(
        "/api/casussen",
        json={"lead_id": str(lead.id), "startvoorwaarden": START_INTERN},
    )
    assert resp.status_code == 201, resp.text
    return resp.json()


async def _stand(client, casus):
    lead = (await client.get(f"/api/leads/{casus['lead_id']}")).json()
    return lead["stage"], lead["stilstand_door"], lead["stilstand_reden"]


async def test_koelkast_en_terug(client, db_session, casus):
    url = f"/api/casussen/{casus['id']}"
    resp = await client.put(f"{url}/koelkast", json=KOELKAST)
    assert resp.status_code == 200, resp.text
    assert resp.json()["koelkast_door"] == "organisatie"
    assert resp.json()["lead"]["stage"] == "koelkast"
    assert await _stand(client, casus) == ("koelkast", "organisatie", "Geen tijd")
    lead = (await client.get(f"/api/leads/{casus['lead_id']}")).json()
    assert lead["stilstand_verwacht_terug"] == LATER

    # Bijwerken gaat mee, zonder nog een stap in de tijdlijn.
    await client.put(f"{url}/koelkast", json={**KOELKAST, "door": "ons"})
    assert await _stand(client, casus) == ("koelkast", "ons", "Geen tijd")
    stappen = (
        await db_session.scalars(
            select(LeadActivity).where(
                LeadActivity.lead_id == uuid.UUID(casus["lead_id"]),
                LeadActivity.activity_type == "stage_change",
            )
        )
    ).all()
    assert len(stappen) == 1

    resp = await client.delete(f"{url}/koelkast")
    assert resp.json()["koelkast_door"] is None
    assert await _stand(client, casus) == ("in_the_pocket", None, None)


async def test_done_pas_in_de_laatste_fase(client, casus):
    url = f"/api/casussen/{casus['id']}"
    await client.put(url, json={"fase": "delen"})
    assert (await _stand(client, casus))[0] == "in_the_pocket"
    await client.put(url, json={"fase": "besluiten"})
    assert (await _stand(client, casus))[0] == "done"
    await client.put(url, json={"fase": "uitvoeren"})
    assert (await _stand(client, casus))[0] == "in_the_pocket"
    # Uit de koelkast rechtstreeks naar de laatste fase.
    await client.put(f"{url}/koelkast", json=KOELKAST)
    await client.put(url, json={"fase": "besluiten", "uit_koelkast": True})
    assert await _stand(client, casus) == ("done", None, None)


async def test_afwijzen_en_heropenen(client, casus):
    url = f"/api/casussen/{casus['id']}"
    await client.put(f"{url}/koelkast", json=KOELKAST)
    resp = await client.put(f"{url}/afgewezen", json=AFWIJZING)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["afgewezen_sinds"] and body["afgewezen_door"] == "ons"
    assert body["koelkast_sinds"] is None
    assert body["fase"] == casus["fase"]
    assert await _stand(client, casus) == (
        "afgewezen",
        "ons",
        "Past niet bij de focus",
    )

    resp = await client.put(url, json={"fase": "uitvoeren"})
    assert resp.status_code == 409
    assert "Heropen" in resp.json()["detail"]
    resp = await client.put(url, json={"fase": "uitvoeren", "heropen": True})
    assert resp.status_code == 200, resp.text
    assert resp.json()["afgewezen_sinds"] is None
    assert await _stand(client, casus) == ("in_the_pocket", None, None)

    # Van Afgewezen naar de koelkast, en heropenen zonder andere fase.
    await client.put(f"{url}/afgewezen", json=AFWIJZING)
    resp = await client.put(f"{url}/koelkast", json=KOELKAST)
    assert resp.json()["afgewezen_sinds"] is None
    assert (await _stand(client, casus))[0] == "koelkast"
    await client.put(f"{url}/afgewezen", json=AFWIJZING)
    assert (await client.delete(f"{url}/afgewezen")).status_code == 200
    assert (await client.delete(f"{url}/afgewezen")).status_code == 200
    assert (await _stand(client, casus))[0] == "in_the_pocket"


@pytest.mark.parametrize(
    "data",
    [
        {"reden": "Waarom"},
        {"door": "ons"},
        {"reden": "  ", "door": "ons"},
        {"reden": "Waarom", "door": "iemand"},
    ],
)
async def test_afwijzen_vraagt_reden_en_wie(client, casus, data):
    resp = await client.put(f"/api/casussen/{casus['id']}/afgewezen", json=data)
    assert resp.status_code == 422


async def test_afgewezen_casus_is_niet_meer_buiten(client, casus):
    url = f"/api/casussen/{casus['id']}"
    await client.put(url, json={"fase": "besluiten"})
    publiek = {"public_title": "Buiten", "public_resultaat": "Resultaat"}
    assert (await client.put(f"{url}/publiek", json=publiek)).status_code == 200
    resp = await client.put(f"{url}/afgewezen", json=AFWIJZING)
    assert resp.json()["published_at"] is None
    assert (await client.put(f"{url}/publiek", json=publiek)).status_code == 400
    # Heropend staat hij weer in de laatste fase, maar niet vanzelf buiten.
    resp = await client.delete(f"{url}/afgewezen")
    assert resp.json()["published_at"] is None
    assert (await _stand(client, casus))[0] == "done"


async def test_lead_met_casus_zelf_verplaatsen_kan_niet(client, casus):
    url = f"/api/leads/{casus['lead_id']}"
    resp = await client.post(f"{url}/move", json={"stage": "verkennen"})
    assert resp.status_code == 409
    assert "RegelReis" in resp.json()["detail"]
    # Ook de toelichting komt van de casus.
    await client.put(f"/api/casussen/{casus['id']}/koelkast", json=KOELKAST)
    resp = await client.put(url, json={"stilstand": {**KOELKAST, "door": "ons"}})
    assert resp.status_code == 409
    assert (await _stand(client, casus))[1] == "organisatie"


async def test_lead_zonder_casus(client, db_session, initiatief):
    lead = await _lead(db_session, initiatief, "verkennen")
    url = f"/api/leads/{lead.id}"
    resp = await client.post(
        f"{url}/move", json={"stage": "koelkast", "stilstand": KOELKAST}
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["stilstand_door"] == "organisatie"
    assert resp.json()["stilstand_verwacht_terug"] == LATER

    # Afgewezen heeft geen datum.
    resp = await client.put(url, json={"stage": "afgewezen", "stilstand": KOELKAST})
    assert resp.status_code == 200, resp.text
    assert resp.json()["stage"] == "afgewezen"
    assert resp.json()["stilstand_verwacht_terug"] is None
    # Alleen de toelichting bijwerken kan ook.
    resp = await client.put(url, json={"stilstand": AFWIJZING})
    assert resp.json()["stilstand_door"] == "ons"

    resp = await client.post(f"{url}/move", json={"stage": "verkennen"})
    assert resp.json()["stilstand_door"] is None
    assert resp.json()["stilstand_reden"] is None

    # Een koelkast zonder datum of met een oude datum.
    gisteren = (date.today() - timedelta(days=1)).isoformat()
    for terug in (None, gisteren):
        resp = await client.post(
            f"{url}/move",
            json={
                "stage": "koelkast",
                "stilstand": {**KOELKAST, "verwacht_terug": terug},
            },
        )
        assert resp.status_code == 422


async def test_zonder_kolom_blijft_de_lead_in_de_startkolom(
    client, db_session, initiatief, casus
):
    for kolom in await LeadColumnRepository(db_session).list_for_initiatief(
        initiatief.id
    ):
        if kolom.slug == "done":
            await db_session.delete(kolom)
    await db_session.flush()
    url = f"/api/casussen/{casus['id']}"
    await client.put(f"{url}/koelkast", json=KOELKAST)
    resp = await client.put(url, json={"fase": "besluiten", "uit_koelkast": True})
    assert resp.status_code == 200, resp.text
    assert await _stand(client, casus) == ("in_the_pocket", None, None)


async def test_andere_funnel_andere_laatste_fase(client, initiatief, casus):
    assert (
        await client.put(f"/api/casussen/{casus['id']}", json={"fase": "besluiten"})
    ).status_code == 200
    fases = [
        {"id": "start", "naam": "Start", "kleur": "lintblauw"},
        {"id": "besluiten", "naam": "Besluiten", "kleur": "mosgroen"},
        {"id": "nazorg", "naam": "Nazorg", "kleur": "groen"},
    ]
    resp = await client.put(
        f"/api/initiatieven/{initiatief.id}/settings", json={"casus_fases": fases}
    )
    assert resp.status_code == 200, resp.text
    assert (await _stand(client, casus))[0] == "in_the_pocket"


async def test_kolommen_bij_aanzetten_van_casussen(client, db_session):
    init = Initiatief(id=uuid.uuid4(), naam="Nieuw", slug="rr-nieuw")
    db_session.add(init)
    await db_session.flush()
    repo = LeadColumnRepository(db_session)
    await repo.seed_defaults(init.id)
    url = f"/api/initiatieven/{init.id}/settings"
    resp = await client.put(url, json={"casussen_enabled": True})
    assert resp.status_code == 200, resp.text
    slugs = [k.slug for k in await repo.list_for_initiatief(init.id)]
    assert slugs[-4:] == ["in_the_pocket", "done", "koelkast", "afgewezen"]

    # Weggehaald blijft weg zolang de schakelaar niet opnieuw omgaat.
    for kolom in await repo.list_for_initiatief(init.id):
        if kolom.slug == "done":
            await db_session.delete(kolom)
    await db_session.flush()
    await client.put(url, json={"casussen_enabled": True})
    slugs = [k.slug for k in await repo.list_for_initiatief(init.id)]
    assert "done" not in slugs


async def test_toegang_tot_afwijzen(client, db_session, initiatief, casus):
    url = f"/api/casussen/{casus['id']}/afgewezen"
    kijker = await make_person(db_session, "Kijker")
    db_session.add(
        ResourcePermission(
            person_id=kijker.id,
            resource_type="initiatief",
            resource_id=initiatief.id,
            rol="viewer",
        )
    )
    await db_session.flush()
    async with client_as(db_session, kijker) as c:
        assert (await c.put(url, json=AFWIJZING)).status_code == 403
        assert (await c.delete(url)).status_code == 403
    buiten = await make_person(db_session, "Buiten")
    async with client_as(db_session, buiten) as c:
        assert (await c.put(url, json=AFWIJZING)).status_code == 404
        assert (await c.delete(url)).status_code == 404
    assert (await _stand(client, casus))[0] == "in_the_pocket"


async def test_database_weigert_halve_afwijzing(db_session, casus):
    for zet in [
        "afgewezen_sinds = now()",
        "afgewezen_sinds = now(), afgewezen_reden = 'Waarom'",
        "afgewezen_sinds = now(), afgewezen_reden = 'Waarom', afgewezen_door = 'x'",
        "koelkast_door = 'ons'",
    ]:
        with pytest.raises(IntegrityError):
            async with db_session.begin_nested():
                await db_session.execute(
                    text(f"UPDATE casus SET {zet} WHERE id = :id"),  # noqa: S608
                    {"id": casus["id"]},
                )


async def test_zonder_casus_niet_zelf_naar_done(client, db_session, initiatief):
    lead = await _lead(db_session, initiatief)
    url = f"/api/leads/{lead.id}"
    pogingen = [
        await client.post(f"{url}/move", json={"stage": "done"}),
        await client.put(url, json={"stage": "done"}),
        await client.post(
            "/api/leads",
            json={
                "title": "Nieuw",
                "stage": "done",
                "initiatief_id": str(initiatief.id),
            },
        ),
    ]
    for resp in pogingen:
        assert resp.status_code == 409, resp.text
        assert "Start eerst een casus" in resp.json()["detail"]
    assert (await client.get(url)).json()["stage"] == "in_the_pocket"

    # Zonder casussen is een eigen kolom Done een gewone kolom.
    initiatief.casussen_enabled = False
    await db_session.flush()
    resp = await client.post(f"{url}/move", json={"stage": "done"})
    assert resp.status_code == 200, resp.text


async def test_casus_weg_haalt_de_lead_uit_done(client, casus):
    url = f"/api/casussen/{casus['id']}"
    await client.put(url, json={"fase": "besluiten"})
    assert (await _stand(client, casus))[0] == "done"
    assert (await client.delete(url)).status_code == 204
    assert (await _stand(client, casus))[0] == "in_the_pocket"


async def test_afronden_maakt_een_lead_niet_openbaar(client, db_session, initiatief):
    initiatief.public_page_enabled = True
    for kolom in await LeadColumnRepository(db_session).list_for_initiatief(
        initiatief.id
    ):
        if kolom.slug == "in_the_pocket":
            kolom.is_public_visible = False
    lead = await _lead(db_session, initiatief)
    lead.public_visible = True
    lead.public_title = "Publieke titel"
    await db_session.flush()
    resp = await client.post(
        "/api/casussen",
        json={"lead_id": str(lead.id), "startvoorwaarden": START_INTERN},
    )
    casus = resp.json()
    pagina = f"/api/public/initiatieven/by-slug/{initiatief.slug}"
    assert "Publieke titel" not in (await client.get(pagina)).text
    await client.put(f"/api/casussen/{casus['id']}", json={"fase": "besluiten"})
    assert (await _stand(client, casus))[0] == "done"
    resp = await client.get(pagina)
    assert resp.status_code == 200
    assert "Publieke titel" not in resp.text


async def _kolommen(db_session, initiatief):
    kolommen = await LeadColumnRepository(db_session).list_for_initiatief(initiatief.id)
    return {k.slug: k.id for k in kolommen}


async def test_kolom_weg_zet_geen_lead_zonder_casus_in_done(
    client, db_session, initiatief
):
    lead = await _lead(db_session, initiatief, "verkennen")
    k = await _kolommen(db_session, initiatief)
    url = f"/api/initiatieven/{initiatief.id}/columns/{k['verkennen']}"
    resp = await client.delete(url, params={"move_to": str(k["done"])})
    assert resp.status_code == 409, resp.text
    assert "zonder casus" in resp.json()["detail"]
    assert (await client.get(f"/api/leads/{lead.id}")).json()["stage"] == "verkennen"
    resp = await client.delete(url, params={"move_to": str(k["follow_up"])})
    assert resp.status_code == 204, resp.text
    assert (await client.get(f"/api/leads/{lead.id}")).json()["stage"] == "follow_up"


@pytest.mark.parametrize(
    ("weg", "naar", "verwacht"),
    [
        # De casus loopt: niet in Afgewezen of Done, maar in de startkolom.
        ("in_the_pocket", "afgewezen", "follow_up"),
        ("in_the_pocket", "done", "follow_up"),
        # De casus staat in de koelkast, en die kolom gaat weg.
        ("koelkast", "afgewezen", "in_the_pocket"),
        ("koelkast", "verkennen", "in_the_pocket"),
    ],
)
async def test_kolom_weg_lead_met_casus_blijft_volgen(
    client, db_session, initiatief, casus, weg, naar, verwacht
):
    if weg == "koelkast":
        await client.put(f"/api/casussen/{casus['id']}/koelkast", json=KOELKAST)
    k = await _kolommen(db_session, initiatief)
    resp = await client.delete(
        f"/api/initiatieven/{initiatief.id}/columns/{k[weg]}",
        params={"move_to": str(k[naar])},
    )
    assert resp.status_code == 204, resp.text
    assert await _stand(client, casus) == (verwacht, None, None)


async def test_lead_niet_naar_een_initiatief_dat_je_niet_ziet(db_session, initiatief):
    eigen = Initiatief(id=uuid.uuid4(), naam="Eigen", slug="rr-eigen")
    db_session.add(eigen)
    await db_session.flush()
    await LeadColumnRepository(db_session).seed_defaults(eigen.id)
    lead = await _lead(db_session, eigen)
    lid = await make_person(db_session, "Lid")
    db_session.add(
        ResourcePermission(
            person_id=lid.id,
            resource_type="initiatief",
            resource_id=eigen.id,
            rol="contributor",
        )
    )
    await db_session.flush()
    async with client_as(db_session, lid) as c:
        # Ook met Done: de melding zegt niets over het andere initiatief.
        for extra in ({}, {"stage": "done"}):
            for doel in (initiatief.id, uuid.uuid4()):
                resp = await c.put(
                    f"/api/leads/{lead.id}", json={"initiatief_id": str(doel), **extra}
                )
                assert resp.status_code == 403, resp.text
                assert resp.json()["detail"] == "Geen toegang tot dit initiatief"
    await db_session.refresh(lead)
    assert lead.initiatief_id == eigen.id
