"""Comprehensive API tests for the organisatie router."""

import uuid
from datetime import date, timedelta

import pytest

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.role import PersonRole

# ---------------------------------------------------------------------------
# List organisatie
# ---------------------------------------------------------------------------


async def test_list_organisatie_flat_returns_200(client):
    """GET /api/organisatie returns 200 and a list in flat format."""
    resp = await client.get("/api/organisatie")
    assert resp.status_code == 200
    assert isinstance(resp.json(), list)


async def test_list_organisatie_flat_includes_created(client, sample_organisatie):
    """GET /api/organisatie (flat) includes the fixture org unit."""
    resp = await client.get("/api/organisatie", params={"format": "flat"})
    assert resp.status_code == 200
    data = resp.json()
    ids = {item["id"] for item in data}
    assert str(sample_organisatie.id) in ids


async def test_list_organisatie_tree_format(
    client, sample_organisatie, child_organisatie
):
    """GET /api/organisatie?format=tree returns a tree structure with children."""
    resp = await client.get("/api/organisatie", params={"format": "tree"})
    assert resp.status_code == 200
    data = resp.json()
    assert isinstance(data, list)
    # Find the root node for our test ministerie
    test_root = None
    for node in data:
        if node["id"] == str(sample_organisatie.id):
            test_root = node
            break
    assert test_root is not None, "Test ministerie should appear as root node"
    assert "children" in test_root
    child_ids = {c["id"] for c in test_root["children"]}
    assert str(child_organisatie.id) in child_ids


# ---------------------------------------------------------------------------
# Search organisatie
# ---------------------------------------------------------------------------


async def test_search_organisatie(client, sample_organisatie):
    """GET /api/organisatie/search?q=... returns matching org units."""
    resp = await client.get("/api/organisatie/search", params={"q": "Test Ministerie"})
    assert resp.status_code == 200
    data = resp.json()
    assert len(data) >= 1
    ids = {item["id"] for item in data}
    assert str(sample_organisatie.id) in ids


async def test_search_organisatie_empty_query_returns_empty(client):
    """GET /api/organisatie/search?q= with empty query returns empty list."""
    resp = await client.get("/api/organisatie/search", params={"q": ""})
    assert resp.status_code == 200
    assert resp.json() == []


async def test_search_organisatie_op_afkorting(client, db_session):
    """Zoeken op afkorting moet de eenheid vinden, ook als die niet in de naam staat."""
    from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid

    db_session.add(
        OrganisatieEenheid(
            naam="Centraal Justitieel Incassobureau",
            afkorting="CJIB",
            type="zbo",
            bron="tooi",
        )
    )
    await db_session.flush()

    resp = await client.get("/api/organisatie/search", params={"q": "CJIB"})
    assert resp.status_code == 200
    data = resp.json()
    assert any(item["afkorting"] == "CJIB" for item in data), data


async def test_search_organisatie_exacte_afkorting_eerst(client, db_session):
    """Bij twee matches op afkorting komt de exacte match eerst."""
    from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid

    db_session.add_all(
        [
            OrganisatieEenheid(
                naam="Org alpha", afkorting="ABC", type="zbo", bron="tooi"
            ),
            OrganisatieEenheid(
                naam="Org beta", afkorting="ABCD", type="zbo", bron="tooi"
            ),
        ]
    )
    await db_session.flush()

    resp = await client.get("/api/organisatie/search", params={"q": "ABC"})
    assert resp.status_code == 200
    data = resp.json()
    assert data[0]["afkorting"] == "ABC", [d["afkorting"] for d in data]


# ---------------------------------------------------------------------------
# Create organisatie
# ---------------------------------------------------------------------------


async def test_create_organisatie(client):
    """POST /api/organisatie creates a new org unit and returns 201."""
    payload = {
        "naam": "Nieuwe Directie",
        "type": "directie",
        "beschrijving": "Een nieuwe directie",
    }
    resp = await client.post("/api/organisatie", json=payload)
    assert resp.status_code == 201
    data = resp.json()
    assert data["naam"] == "Nieuwe Directie"
    assert data["type"] == "directie"
    assert data["beschrijving"] == "Een nieuwe directie"
    assert "id" in data
    assert "created_at" in data


async def test_create_organisatie_with_parent(client, sample_organisatie):
    """POST /api/organisatie with parent_id creates a child unit."""
    payload = {
        "naam": "Sub-afdeling",
        "type": "afdeling",
        "parent_id": str(sample_organisatie.id),
    }
    resp = await client.post("/api/organisatie", json=payload)
    assert resp.status_code == 201
    data = resp.json()
    assert data["parent_id"] == str(sample_organisatie.id)


# ---------------------------------------------------------------------------
# Get organisatie by ID
# ---------------------------------------------------------------------------


async def test_get_organisatie_by_id(client, sample_organisatie):
    """GET /api/organisatie/{id} returns the org unit."""
    resp = await client.get(f"/api/organisatie/{sample_organisatie.id}")
    assert resp.status_code == 200
    data = resp.json()
    assert data["id"] == str(sample_organisatie.id)
    assert data["naam"] == "Test Ministerie"
    assert data["type"] == "ministerie"
    assert data["beschrijving"] == "Een test ministerie"


async def test_get_organisatie_not_found(client):
    """GET /api/organisatie/{id} returns 404 for a non-existent org unit."""
    fake_id = uuid.uuid4()
    resp = await client.get(f"/api/organisatie/{fake_id}")
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# Update organisatie
# ---------------------------------------------------------------------------


async def test_update_organisatie(client, sample_organisatie):
    """PUT /api/organisatie/{id} updates the org unit fields."""
    payload = {"naam": "Gewijzigd Ministerie", "beschrijving": "Bijgewerkt"}
    resp = await client.put(f"/api/organisatie/{sample_organisatie.id}", json=payload)
    assert resp.status_code == 200
    data = resp.json()
    assert data["naam"] == "Gewijzigd Ministerie"
    assert data["beschrijving"] == "Bijgewerkt"
    # type should remain unchanged
    assert data["type"] == "ministerie"


async def test_check_eenheid_write_access_blokkeert_tooi_voor_non_admin(
    db_session, sample_organisatie
):
    """TOOI/synthetische rijen zijn read-only voor non-super_admin.

    Direct getest via _check_eenheid_write_access (de client-tests draaien
    als super_admin en zouden de check skippen).
    """
    from fastapi import HTTPException

    from bouwmeester.api.routes.organisatie import _check_eenheid_write_access
    from bouwmeester.core.org_context import OrgContext
    from bouwmeester.core.permissions import PermissionContext

    sample_organisatie.bron = "tooi"
    sample_organisatie.tooi_uri = "https://identifier.overheid.nl/tooi/id/test/x"
    await db_session.flush()

    perm_ctx = PermissionContext(person_id=None, is_super_admin=False)
    org_ctx = OrgContext(
        person_id=None,
        is_admin=True,  # admin maar niet super_admin
        own_eenheid_ids=set(),
        managed_eenheid_ids=set(),
        visible_eenheid_ids={sample_organisatie.id},
        shared_eenheid_ids=set(),
        shared_node_ids=set(),
    )

    with pytest.raises(HTTPException) as exc:
        await _check_eenheid_write_access(
            db_session, sample_organisatie.id, perm_ctx, org_ctx
        )
    assert exc.value.status_code == 403
    assert "read-only" in exc.value.detail.lower()


async def test_check_eenheid_write_access_synthetisch_geblokkeerd(
    db_session, sample_organisatie
):
    """Synthetische groepen zijn ook read-only voor non-super_admin."""
    from fastapi import HTTPException

    from bouwmeester.api.routes.organisatie import _check_eenheid_write_access
    from bouwmeester.core.org_context import OrgContext
    from bouwmeester.core.permissions import PermissionContext

    sample_organisatie.bron = "synthetisch"
    await db_session.flush()

    perm_ctx = PermissionContext(person_id=None, is_super_admin=False)
    org_ctx = OrgContext(
        person_id=None,
        is_admin=True,
        own_eenheid_ids=set(),
        managed_eenheid_ids=set(),
        visible_eenheid_ids={sample_organisatie.id},
        shared_eenheid_ids=set(),
        shared_node_ids=set(),
    )

    with pytest.raises(HTTPException) as exc:
        await _check_eenheid_write_access(
            db_session, sample_organisatie.id, perm_ctx, org_ctx
        )
    assert exc.value.status_code == 403


async def test_check_eenheid_write_access_handmatig_blijft_muteerbaar(
    db_session, sample_organisatie
):
    """Handmatige rijen (default) blijven muteerbaar voor in-scope users."""
    from bouwmeester.api.routes.organisatie import _check_eenheid_write_access
    from bouwmeester.core.org_context import OrgContext
    from bouwmeester.core.permissions import PermissionContext

    perm_ctx = PermissionContext(person_id=None, is_super_admin=False)
    org_ctx = OrgContext(
        person_id=None,
        is_admin=True,
        own_eenheid_ids=set(),
        managed_eenheid_ids=set(),
        visible_eenheid_ids={sample_organisatie.id},
        shared_eenheid_ids=set(),
        shared_node_ids=set(),
    )
    # Geen exception
    await _check_eenheid_write_access(
        db_session, sample_organisatie.id, perm_ctx, org_ctx
    )


# ---------------------------------------------------------------------------
# Delete organisatie
# ---------------------------------------------------------------------------


async def test_delete_organisatie_without_children(client, sample_organisatie):
    """DELETE /api/organisatie/{id} removes a childless org unit and returns 204."""
    resp = await client.delete(f"/api/organisatie/{sample_organisatie.id}")
    assert resp.status_code == 204

    # Verify it is gone
    get_resp = await client.get(f"/api/organisatie/{sample_organisatie.id}")
    assert get_resp.status_code == 404


async def test_delete_organisatie_with_children_fails(
    client, sample_organisatie, child_organisatie
):
    """DELETE /api/organisatie/{id} returns 409 if org unit has children."""
    resp = await client.delete(f"/api/organisatie/{sample_organisatie.id}")
    assert resp.status_code == 409
    assert "eenheden onder" in resp.json()["detail"]


async def test_delete_organisatie_with_personen_fails(
    client, db_session, sample_organisatie, sample_person
):
    """DELETE /api/organisatie/{id} returns 409 if org unit has active personen."""
    # Link person to org unit via the junction table
    link = PersonOrganisatieEenheid(
        id=uuid.uuid4(),
        person_id=sample_person.id,
        organisatie_eenheid_id=sample_organisatie.id,
        dienstverband="in_dienst",
        start_datum=date(2024, 1, 1),
        eind_datum=None,
    )
    db_session.add(link)
    await db_session.flush()

    resp = await client.delete(f"/api/organisatie/{sample_organisatie.id}")
    assert resp.status_code == 409
    assert "mensen" in resp.json()["detail"]


# ---------------------------------------------------------------------------
# Managed-by
# ---------------------------------------------------------------------------


async def test_managed_by_with_manager(
    client, db_session, sample_organisatie, sample_person
):
    """GET /api/organisatie/managed-by/{person_id} returns units managed by person."""
    from datetime import date

    from bouwmeester.models.role import PersonRole

    # Set sample_person as unit_manager via RBAC
    db_session.add(
        PersonRole(
            person_id=sample_person.id,
            role_id="unit_manager",
            organisatie_eenheid_id=sample_organisatie.id,
            start_datum=date.today(),
        )
    )
    await db_session.flush()

    resp = await client.get(f"/api/organisatie/managed-by/{sample_person.id}")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data) >= 1
    ids = {item["id"] for item in data}
    assert str(sample_organisatie.id) in ids


async def test_managed_by_without_data(client):
    """Managed-by returns empty list for non-manager."""
    fake_person_id = uuid.uuid4()
    resp = await client.get(f"/api/organisatie/managed-by/{fake_person_id}")
    assert resp.status_code == 200
    assert resp.json() == []


# ---------------------------------------------------------------------------
# Personen for organisatie
# ---------------------------------------------------------------------------


async def test_get_personen_for_organisatie(
    client, db_session, sample_organisatie, sample_person
):
    """GET /api/organisatie/{id}/personen returns people linked to the org unit."""
    # Link person to org unit via the junction table
    link = PersonOrganisatieEenheid(
        id=uuid.uuid4(),
        person_id=sample_person.id,
        organisatie_eenheid_id=sample_organisatie.id,
        dienstverband="in_dienst",
        start_datum=date(2024, 1, 1),
        eind_datum=None,
    )
    db_session.add(link)
    await db_session.flush()

    resp = await client.get(f"/api/organisatie/{sample_organisatie.id}/personen")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data) >= 1
    names = {p["naam"] for p in data}
    assert "Jan Tester" in names


async def test_get_personen_for_organisatie_empty(client, sample_organisatie):
    """GET /api/organisatie/{id}/personen returns empty when no people linked."""
    resp = await client.get(f"/api/organisatie/{sample_organisatie.id}/personen")
    assert resp.status_code == 200
    assert resp.json() == []


# ---------------------------------------------------------------------------
# Cycle detection
# ---------------------------------------------------------------------------


async def test_update_organisatie_self_parent_rejected(client, sample_organisatie):
    """PUT /api/organisatie/{id} rejects setting parent_id to itself."""
    payload = {"parent_id": str(sample_organisatie.id)}
    resp = await client.put(f"/api/organisatie/{sample_organisatie.id}", json=payload)
    assert resp.status_code == 400
    assert "onder zichzelf" in resp.json()["detail"]


async def test_update_organisatie_rejects_circular_parent(
    client, sample_organisatie, child_organisatie
):
    """PUT /api/organisatie/{id} rejects setting parent to a descendant (cycle)."""
    # sample_organisatie -> child_organisatie (parent/child)
    # Try to make sample_organisatie a child of child_organisatie → cycle
    payload = {"parent_id": str(child_organisatie.id)}
    resp = await client.put(f"/api/organisatie/{sample_organisatie.id}", json=payload)
    assert resp.status_code == 400
    assert "onder deze eenheid zelf" in resp.json()["detail"]


async def test_a_synced_eenheid_counts_everywhere(
    client, db_session, sample_organisatie, sample_person
):
    """The syncs write ``parent_id`` and no history of it."""
    directie = OrganisatieEenheid(
        naam="Directie Opgehaald",
        type="directie",
        bron="organogram_scrape",
        parent_id=sample_organisatie.id,
    )
    db_session.add(directie)
    await db_session.flush()
    db_session.add(
        PersonOrganisatieEenheid(
            person_id=sample_person.id,
            organisatie_eenheid_id=directie.id,
            start_datum=date.today(),
        )
    )
    await db_session.flush()
    boven = str(sample_organisatie.id)

    roots = (await client.get("/api/organisatie/tree-children")).json()
    assert str(directie.id) not in [r["id"] for r in roots]
    assert next(r for r in roots if r["id"] == boven)["has_children"]

    below = await client.get(
        "/api/organisatie/tree-children", params={"parent_id": boven}
    )
    assert [r["id"] for r in below.json()] == [str(directie.id)]

    people = await client.get(f"/api/organisatie/{boven}/personen?recursive=true")
    assert sample_person.naam in people.text

    assert (await client.delete(f"/api/organisatie/{boven}")).status_code == 409


async def test_moving_a_synced_eenheid_keeps_where_it_was(
    client, db_session, sample_organisatie
):
    """A sync fills only the eenheid, without records of its name and place."""
    eenheid = OrganisatieEenheid(
        naam="Directie Oud",
        type="directie",
        bron="organogram_scrape",
        parent_id=sample_organisatie.id,
        geldig_van=date(2026, 5, 1),
    )
    nieuw = OrganisatieEenheid(naam="Ministerie Nieuw", type="ministerie")
    db_session.add_all([eenheid, nieuw])
    await db_session.flush()

    resp = await client.put(
        f"/api/organisatie/{eenheid.id}",
        json={
            "naam": "Directie Nieuw",
            "parent_id": str(nieuw.id),
            "wijzig_datum": "2026-06-01",
        },
    )
    assert resp.status_code == 200

    ouders = (await client.get(f"/api/organisatie/{eenheid.id}/history/parents")).json()
    assert [(o["parent_id"], o["geldig_van"], o["geldig_tot"]) for o in ouders] == [
        (str(nieuw.id), "2026-06-01", None),
        (str(sample_organisatie.id), "2026-05-01", "2026-06-01"),
    ]
    namen = (await client.get(f"/api/organisatie/{eenheid.id}/history/namen")).json()
    assert [n["naam"] for n in namen] == ["Directie Nieuw", "Directie Oud"]


async def test_a_move_cannot_be_planned_ahead(client, sample_organisatie):
    """The new place counts at once, so a later date would be untrue."""
    morgen = (date.today() + timedelta(days=1)).isoformat()
    resp = await client.put(
        f"/api/organisatie/{sample_organisatie.id}",
        json={"naam": "Later", "wijzig_datum": morgen},
    )
    assert resp.status_code == 400


async def test_a_type_cannot_be_made_up(client, db_session, sample_organisatie):
    nieuw = {"naam": "Proef", "type": "directoraat"}
    assert (await client.post("/api/organisatie", json=nieuw)).status_code == 400
    url = f"/api/organisatie/{sample_organisatie.id}"
    assert (await client.put(url, json=nieuw)).status_code == 400

    # A type from a source stays when the rest is edited.
    gemeente = OrganisatieEenheid(naam="Gemeente Proef", type="gemeente", bron="tooi")
    db_session.add(gemeente)
    await db_session.flush()
    resp = await client.put(
        f"/api/organisatie/{gemeente.id}",
        json={"naam": "Gemeente Proef", "type": "gemeente", "website": "https://x.nl"},
    )
    assert resp.status_code == 200


async def test_roles_on_an_eenheid(
    client, db_session, sample_organisatie, sample_person
):
    db_session.add(
        PersonRole(
            person_id=sample_person.id,
            role_id="unit_manager",
            organisatie_eenheid_id=sample_organisatie.id,
            start_datum=date.today(),
        )
    )
    await db_session.flush()
    eenheid_id = sample_organisatie.id
    naam = sample_organisatie.naam
    # As in a request of its own: nothing of it is loaded yet.
    db_session.expunge_all()
    resp = await client.get(f"/api/roles/eenheid/{eenheid_id}/assignments")
    assert resp.status_code == 200
    assert [r["organisatie_eenheid_naam"] for r in resp.json()] == [naam]
