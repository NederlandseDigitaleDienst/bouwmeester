"""Everyone who sees a lead may edit it.

Deleting it, moving it to another initiatief and putting it on the public page
take a contributor, or for a lead without an initiatief who is involved in it.
"""

import uuid

import pytest

from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.resource_permission import ResourcePermission
from tests.factories import client_as, make_person


@pytest.fixture
async def initiatief(db_session):
    row = Initiatief(naam="Rechten", slug=f"rechten-{uuid.uuid4().hex[:6]}")
    db_session.add(row)
    await db_session.flush()
    return row


async def _member(db, initiatief, rol):
    person = await make_person(db, rol.title())
    db.add(
        ResourcePermission(
            person_id=person.id,
            resource_type="initiatief",
            resource_id=initiatief.id,
            rol=rol,
        )
    )
    await db.flush()
    return person


async def _lead(db, **fields):
    lead = Lead(title="Lead", stage="verkennen", **fields)
    db.add(lead)
    await db.flush()
    return lead


async def _answers(client, lead) -> dict[str, int]:
    """Edit, publish and delete, in that order."""
    url = f"/api/leads/{lead.id}"
    public = {"public_visible": True, "public_title": "Buiten"}
    update = {"titel": "t", "body_public": "tekst", "publish": True}
    return {
        "read": (await client.get(url)).status_code,
        "note": (
            await client.post(f"{url}/activities", json={"content": "x"})
        ).status_code,
        "edit": (await client.put(url, json={"title": "Nieuw"})).status_code,
        "public": (await client.put(url, json=public)).status_code,
        "publish": (await client.post(f"{url}/updates", json=update)).status_code,
        "delete": (await client.delete(url)).status_code,
    }


ALL = dict(read=200, note=201, edit=200, public=200, publish=201, delete=204)
EDITS = ALL | dict(public=403, publish=403, delete=403)


@pytest.mark.parametrize(
    ("rol", "assigned", "expected"),
    [
        ("viewer", False, EDITS),
        ("viewer", True, EDITS),
        ("contributor", False, ALL),
        ("eigenaar", False, ALL),
    ],
)
async def test_lead_of_an_initiatief(db_session, initiatief, rol, assigned, expected):
    person = await _member(db_session, initiatief, rol)
    lead = await _lead(
        db_session,
        initiatief_id=initiatief.id,
        assignee_id=person.id if assigned else None,
    )
    async with client_as(db_session, person) as client:
        assert await _answers(client, lead) == expected


async def test_lead_without_an_initiatief(db_session):
    maker = await make_person(db_session, "Maker")
    other = await make_person(db_session, "Ander")
    async with client_as(db_session, maker) as client:
        made = (await client.post("/api/leads", json={"title": "Van mij"})).json()
    lead = await db_session.get(Lead, uuid.UUID(made["id"]))
    async with client_as(db_session, other) as client:
        assert await _answers(client, lead) == EDITS
        assert await _answers(client, await _lead(db_session)) == EDITS
    async with client_as(db_session, maker) as client:
        assert await _answers(client, lead) == ALL


async def test_viewer_does_not_take_a_lead_along(db_session, initiatief):
    viewer = await _member(db_session, initiatief, "viewer")
    lead = await _lead(db_session, initiatief_id=initiatief.id, assignee_id=viewer.id)
    async with client_as(db_session, viewer) as client:
        own = (await client.post("/api/initiatieven", json={"naam": "Eigen"})).json()
        moved = await client.put(
            f"/api/leads/{lead.id}", json={"initiatief_id": own["id"]}
        )
        assert moved.status_code == 403


async def test_what_is_outside_changes_only_by_a_contributor(db_session, initiatief):
    viewer = await _member(db_session, initiatief, "viewer")
    lead = await _lead(
        db_session,
        initiatief_id=initiatief.id,
        public_visible=True,
        public_title="Buiten",
    )
    url = f"/api/leads/{lead.id}"
    async with client_as(db_session, viewer) as client:
        other = await client.put(url, json={"public_title": "Anders"})
        assert other.status_code == 403
        new = {"title": "x", "initiatief_id": str(initiatief.id)}
        made = await client.post("/api/leads", json=new | {"public_visible": True})
        assert made.status_code == 403
        # Taking it off the page is for everyone who sees it.
        off = await client.put(url, json={"public_visible": False})
        assert off.status_code == 200


async def test_an_update_without_public_text_stays_inside(db_session, initiatief):
    viewer = await _member(db_session, initiatief, "viewer")
    lead = await _lead(db_session, initiatief_id=initiatief.id)
    url = f"/api/leads/{lead.id}/updates"
    async with client_as(db_session, viewer) as client:
        inside = {"titel": "t", "body_internal": "tekst"}
        made = await client.post(url, json=inside | {"publish": True})
        assert made.status_code == 201
        draft = (await client.post(url, json=inside)).json()
        done = await client.post(f"{url}/{draft['id']}/publish")
        assert done.status_code == 200
        outside = {"titel": "t", "body_public": "tekst"}
        draft = (await client.post(url, json=outside)).json()
        done = await client.post(f"{url}/{draft['id']}/publish")
        assert done.status_code == 403


async def test_viewer_changes_no_search_terms(db_session, initiatief):
    url = f"/api/initiatieven/{initiatief.id}"
    for rol, term, context in (("viewer", 403, 403), ("contributor", 201, 200)):
        person = await _member(db_session, initiatief, rol)
        async with client_as(db_session, person) as client:
            made = await client.post(f"{url}/abonnementen", json={"term": "digitaal"})
            assert made.status_code == term
            text = await client.put(f"{url}/signaalcontext", json={"tekst": "x"})
            assert text.status_code == context
