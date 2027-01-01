"""Comprehensive API tests for the parlementair router."""

import uuid
from datetime import UTC, date, datetime, timedelta

# ---------------------------------------------------------------------------
# Fixtures (local to parlementair tests)
# ---------------------------------------------------------------------------


async def _create_parlementair_item(db_session, corpus_node_id=None, status="pending"):
    """Helper to create a ParlementairItem record."""
    from bouwmeester.models.parlementair_item import ParlementairItem

    item = ParlementairItem(
        id=uuid.uuid4(),
        type="motie",
        zaak_id=f"zaak-{uuid.uuid4().hex[:8]}",
        zaak_nummer="36200-VII-42",
        titel="Test motie",
        onderwerp="Test onderwerp",
        bron="tweede_kamer",
        datum=date(2024, 6, 15),
        status=status,
        corpus_node_id=corpus_node_id,
    )
    db_session.add(item)
    await db_session.flush()
    return item


async def _create_suggested_edge(
    db_session, parlementair_item_id, target_node_id, edge_type_id
):
    """Helper to create a SuggestedEdge record."""
    from bouwmeester.models.parlementair_item import SuggestedEdge

    se = SuggestedEdge(
        id=uuid.uuid4(),
        parlementair_item_id=parlementair_item_id,
        target_node_id=target_node_id,
        edge_type_id=edge_type_id,
        confidence=0.85,
        reason="Automatisch gevonden",
        status="pending",
    )
    db_session.add(se)
    await db_session.flush()
    return se


# ---------------------------------------------------------------------------
# List imports
# ---------------------------------------------------------------------------


async def test_list_imports_returns_200(client):
    """GET /api/parlementair/imports returns 200 and a list."""
    resp = await client.get("/api/parlementair/imports")
    assert resp.status_code == 200
    assert isinstance(resp.json(), list)


async def test_list_imports_includes_fixture(client, db_session):
    """GET /api/parlementair/imports includes a created import."""
    item = await _create_parlementair_item(db_session)
    resp = await client.get("/api/parlementair/imports")
    assert resp.status_code == 200
    ids = {m["id"] for m in resp.json()}
    assert str(item.id) in ids


async def test_list_imports_filter_by_status(client, db_session):
    """GET /api/parlementair/imports?status=pending filters by status."""
    await _create_parlementair_item(db_session, status="pending")
    resp = await client.get("/api/parlementair/imports", params={"status": "pending"})
    assert resp.status_code == 200
    data = resp.json()
    assert all(m["status"] == "pending" for m in data)


# ---------------------------------------------------------------------------
# Get import by ID
# ---------------------------------------------------------------------------


async def test_get_import_by_id(client, db_session):
    """GET /api/parlementair/imports/{id} returns the import."""
    item = await _create_parlementair_item(db_session)
    resp = await client.get(f"/api/parlementair/imports/{item.id}")
    assert resp.status_code == 200
    data = resp.json()
    assert data["id"] == str(item.id)
    assert data["titel"] == "Test motie"
    assert data["type"] == "motie"


async def test_get_import_not_found(client):
    """GET /api/parlementair/imports/{id} returns 404 for non-existent."""
    fake_id = uuid.uuid4()
    resp = await client.get(f"/api/parlementair/imports/{fake_id}")
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# Review queue
# ---------------------------------------------------------------------------


async def test_review_queue_returns_200(client):
    """GET /api/parlementair/review-queue returns 200 and a list."""
    resp = await client.get("/api/parlementair/review-queue")
    assert resp.status_code == 200
    assert isinstance(resp.json(), list)


# ---------------------------------------------------------------------------
# Reject import
# ---------------------------------------------------------------------------


async def test_reject_import(client, db_session):
    """PUT /api/parlementair/imports/{id}/reject changes status to rejected."""
    item = await _create_parlementair_item(db_session, status="imported")
    resp = await client.put(f"/api/parlementair/imports/{item.id}/reject")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "rejected"
    assert data["reviewed_at"] is not None


async def test_reject_import_not_found(client):
    """PUT /api/parlementair/imports/{id}/reject returns 404 for non-existent."""
    fake_id = uuid.uuid4()
    resp = await client.put(f"/api/parlementair/imports/{fake_id}/reject")
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# Complete review
# ---------------------------------------------------------------------------


async def test_complete_review(client, db_session, sample_node, sample_person):
    """POST /api/parlementair/imports/{id}/complete sets status to reviewed."""
    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="imported"
    )
    payload = {
        "eigenaar_id": str(sample_person.id),
        "tasks": [],
    }
    resp = await client.post(
        f"/api/parlementair/imports/{item.id}/complete", json=payload
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "reviewed"


async def test_complete_review_with_two_owners(
    client, db_session, sample_node, sample_person, second_person
):
    """A node with two eigenaren used to give a 500 here."""
    from bouwmeester.models.resource_permission import ResourcePermission

    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="imported"
    )
    for person in (second_person, sample_person):
        db_session.add(
            ResourcePermission(
                person_id=person.id,
                resource_type="corpus_node",
                resource_id=sample_node.id,
                rol="eigenaar",
            )
        )
    await db_session.flush()
    resp = await client.post(
        f"/api/parlementair/imports/{item.id}/complete",
        json={"eigenaar_id": str(sample_person.id), "tasks": []},
    )
    assert resp.status_code == 200


async def test_complete_review_not_found(client, sample_person):
    """POST /api/parlementair/imports/{id}/complete returns 404 for non-existent."""
    fake_id = uuid.uuid4()
    payload = {"eigenaar_id": str(sample_person.id), "tasks": []}
    resp = await client.post(
        f"/api/parlementair/imports/{fake_id}/complete", json=payload
    )
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# Approve suggested edge
# ---------------------------------------------------------------------------


async def test_approve_edge(
    client, db_session, sample_node, second_node, sample_edge_type
):
    """PUT /api/parlementair/edges/{id}/approve creates an actual edge."""
    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="imported"
    )
    se = await _create_suggested_edge(
        db_session, item.id, second_node.id, sample_edge_type.id
    )
    resp = await client.put(f"/api/parlementair/edges/{se.id}/approve")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "approved"
    assert data["edge_id"] is not None


async def test_approve_edge_not_found(client):
    """PUT /api/parlementair/edges/{id}/approve returns 404 for non-existent."""
    fake_id = uuid.uuid4()
    resp = await client.put(f"/api/parlementair/edges/{fake_id}/approve")
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# Reject suggested edge
# ---------------------------------------------------------------------------


async def test_reject_edge(
    client, db_session, sample_node, second_node, sample_edge_type
):
    """PUT /api/parlementair/edges/{id}/reject marks edge as rejected."""
    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="imported"
    )
    se = await _create_suggested_edge(
        db_session, item.id, second_node.id, sample_edge_type.id
    )
    resp = await client.put(f"/api/parlementair/edges/{se.id}/reject")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "rejected"


async def test_reject_edge_not_found(client):
    """PUT /api/parlementair/edges/{id}/reject returns 404 for non-existent."""
    fake_id = uuid.uuid4()
    resp = await client.put(f"/api/parlementair/edges/{fake_id}/reject")
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# Update suggested edge type
# ---------------------------------------------------------------------------


async def test_update_suggested_edge_type(
    client, db_session, sample_node, second_node, sample_edge_type
):
    """PATCH /api/parlementair/edges/{id} changes the edge_type_id."""
    from bouwmeester.models.edge_type import EdgeType

    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="imported"
    )
    se = await _create_suggested_edge(
        db_session, item.id, second_node.id, sample_edge_type.id
    )
    # Create a second edge type to switch to
    et2 = EdgeType(
        id="andere_relatie",
        label_nl="Andere relatie",
        label_en="Other relation",
        description="Een andere relatie",
        is_custom=True,
    )
    db_session.add(et2)
    await db_session.flush()

    resp = await client.patch(
        f"/api/parlementair/edges/{se.id}",
        json={"edge_type_id": "andere_relatie"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["edge_type_id"] == "andere_relatie"
    assert data["status"] == "pending"


async def test_update_suggested_edge_not_found(client):
    """PATCH /api/parlementair/edges/{id} returns 404 for non-existent."""
    fake_id = uuid.uuid4()
    resp = await client.patch(
        f"/api/parlementair/edges/{fake_id}",
        json={"edge_type_id": "some_type"},
    )
    assert resp.status_code == 404


async def test_update_suggested_edge_only_pending(
    client, db_session, sample_node, second_node, sample_edge_type
):
    """PATCH /api/parlementair/edges/{id} rejects update if edge is not pending."""
    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="imported"
    )
    se = await _create_suggested_edge(
        db_session, item.id, second_node.id, sample_edge_type.id
    )
    # Approve it first
    await client.put(f"/api/parlementair/edges/{se.id}/approve")

    # Try to update the now-approved edge
    resp = await client.patch(
        f"/api/parlementair/edges/{se.id}",
        json={"edge_type_id": "some_other_type"},
    )
    assert resp.status_code == 400


# ---------------------------------------------------------------------------
# Reset suggested edge
# ---------------------------------------------------------------------------


async def test_reset_suggested_edge_from_approved(
    client, db_session, sample_node, second_node, sample_edge_type
):
    """PUT /api/parlementair/edges/{id}/reset reverts approved edge to pending."""
    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="imported"
    )
    se = await _create_suggested_edge(
        db_session, item.id, second_node.id, sample_edge_type.id
    )
    # Approve first
    approve_resp = await client.put(f"/api/parlementair/edges/{se.id}/approve")
    assert approve_resp.status_code == 200
    assert approve_resp.json()["status"] == "approved"
    assert approve_resp.json()["edge_id"] is not None

    # Reset back to pending
    resp = await client.put(f"/api/parlementair/edges/{se.id}/reset")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "pending"
    assert data["edge_id"] is None


async def test_reset_suggested_edge_from_rejected(
    client, db_session, sample_node, second_node, sample_edge_type
):
    """PUT /api/parlementair/edges/{id}/reset reverts rejected edge to pending."""
    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="imported"
    )
    se = await _create_suggested_edge(
        db_session, item.id, second_node.id, sample_edge_type.id
    )
    # Reject first
    await client.put(f"/api/parlementair/edges/{se.id}/reject")

    # Reset back to pending
    resp = await client.put(f"/api/parlementair/edges/{se.id}/reset")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "pending"


async def test_reset_suggested_edge_not_found(client):
    """PUT /api/parlementair/edges/{id}/reset returns 404 for non-existent."""
    fake_id = uuid.uuid4()
    resp = await client.put(f"/api/parlementair/edges/{fake_id}/reset")
    assert resp.status_code == 404


# ---------------------------------------------------------------------------
# Search imports
# ---------------------------------------------------------------------------


async def test_search_imports_by_titel(client, db_session):
    """GET /api/parlementair/imports?search= filters by titel."""
    item = await _create_parlementair_item(db_session)
    resp = await client.get(
        "/api/parlementair/imports", params={"search": "Test motie"}
    )
    assert resp.status_code == 200
    ids = {m["id"] for m in resp.json()}
    assert str(item.id) in ids


async def test_search_imports_by_onderwerp(client, db_session):
    """GET /api/parlementair/imports?search= filters by onderwerp."""
    item = await _create_parlementair_item(db_session)
    resp = await client.get(
        "/api/parlementair/imports", params={"search": "Test onderwerp"}
    )
    assert resp.status_code == 200
    ids = {m["id"] for m in resp.json()}
    assert str(item.id) in ids


async def test_search_imports_by_zaak_nummer(client, db_session):
    """GET /api/parlementair/imports?search= filters by zaak_nummer."""
    item = await _create_parlementair_item(db_session)
    resp = await client.get(
        "/api/parlementair/imports", params={"search": "36200-VII-42"}
    )
    assert resp.status_code == 200
    ids = {m["id"] for m in resp.json()}
    assert str(item.id) in ids


async def test_search_imports_no_match(client, db_session):
    """GET /api/parlementair/imports?search= returns empty for non-matching query."""
    await _create_parlementair_item(db_session)
    resp = await client.get(
        "/api/parlementair/imports", params={"search": "xyz-nonexistent-query"}
    )
    assert resp.status_code == 200
    assert len(resp.json()) == 0


async def test_search_imports_rejects_too_long(client):
    """GET /api/parlementair/imports?search= rejects queries over 500 chars."""
    resp = await client.get("/api/parlementair/imports", params={"search": "a" * 501})
    assert resp.status_code == 422


async def test_search_imports_case_insensitive(client, db_session):
    """GET /api/parlementair/imports?search= is case insensitive."""
    item = await _create_parlementair_item(db_session)
    resp = await client.get(
        "/api/parlementair/imports", params={"search": "test MOTIE"}
    )
    assert resp.status_code == 200
    ids = {m["id"] for m in resp.json()}
    assert str(item.id) in ids


async def test_search_combined_with_status_filter(client, db_session):
    """GET /api/parlementair/imports?search=&status= combines both filters."""
    await _create_parlementair_item(db_session, status="imported")
    resp = await client.get(
        "/api/parlementair/imports",
        params={"search": "Test motie", "status": "reviewed"},
    )
    assert resp.status_code == 200
    # Should not find it because status doesn't match
    assert len(resp.json()) == 0


# ---------------------------------------------------------------------------
# Reopen import
# ---------------------------------------------------------------------------


async def _tasks_of(db_session, item):
    from sqlalchemy import select

    from bouwmeester.models.task import Task

    found = await db_session.scalars(
        select(Task).where(Task.parlementair_item_id == item.id)
    )
    return list(found)


async def test_reopen_rejected_import(client, db_session, sample_node):
    """Reopened it is new again, however old, and nobody gets a task for it."""
    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="rejected"
    )
    item.imported_at = datetime.now(UTC) - timedelta(days=90)
    await db_session.flush()
    resp = await client.put(f"/api/parlementair/imports/{item.id}/reopen")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "imported"
    assert data["stand"] == "nieuw"
    assert data["reviewed_at"] is None
    assert await _tasks_of(db_session, item) == []


async def test_reopen_out_of_scope_creates_corpus_node(client, db_session):
    """Reopen out_of_scope item creates corpus node."""
    item = await _create_parlementair_item(db_session, status="out_of_scope")
    assert item.corpus_node_id is None

    resp = await client.put(f"/api/parlementair/imports/{item.id}/reopen")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "imported"
    assert data["reviewed_at"] is None
    assert data["corpus_node_id"] is not None


async def test_reopen_out_of_scope_with_indieners(client, db_session):
    """Reopen out_of_scope item with indieners creates person records."""
    from bouwmeester.models.parlementair_item import ParlementairItem

    item = ParlementairItem(
        id=uuid.uuid4(),
        type="motie",
        zaak_id=f"zaak-{uuid.uuid4().hex[:8]}",
        zaak_nummer="36200-VII-99",
        titel="Test motie met indiener",
        onderwerp="Test onderwerp indiener",
        bron="tweede_kamer",
        datum=date(2024, 6, 15),
        status="out_of_scope",
        indieners=["J. de Testpersoon", "A. Ander"],
    )
    db_session.add(item)
    await db_session.flush()

    resp = await client.put(f"/api/parlementair/imports/{item.id}/reopen")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "imported"
    assert data["corpus_node_id"] is not None


async def test_reopen_rejected_with_existing_task(client, db_session, sample_node):
    """Reopen a rejected item that already has a review task from initial import."""
    from bouwmeester.models.task import Task

    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="rejected"
    )
    # Simulate existing task from the initial import round
    existing_task = Task(
        id=uuid.uuid4(),
        node_id=sample_node.id,
        title="Beoordeel motie: Test onderwerp",
        status="cancelled",
        priority="hoog",
        parlementair_item_id=item.id,
    )
    db_session.add(existing_task)
    await db_session.flush()

    resp = await client.put(f"/api/parlementair/imports/{item.id}/reopen")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "imported"


async def test_reopen_imported_item_fails(client, db_session):
    """PUT /api/parlementair/imports/{id}/reopen rejects already-imported items."""
    item = await _create_parlementair_item(db_session, status="imported")
    resp = await client.put(f"/api/parlementair/imports/{item.id}/reopen")
    assert resp.status_code == 400


async def test_reopen_reviewed_item_fails(client, db_session):
    """PUT /api/parlementair/imports/{id}/reopen rejects reviewed items."""
    item = await _create_parlementair_item(db_session, status="reviewed")
    resp = await client.put(f"/api/parlementair/imports/{item.id}/reopen")
    assert resp.status_code == 400


async def test_reopen_not_found(client):
    """PUT /api/parlementair/imports/{id}/reopen returns 404 for non-existent."""
    fake_id = uuid.uuid4()
    resp = await client.put(f"/api/parlementair/imports/{fake_id}/reopen")
    assert resp.status_code == 404


async def test_reject_finishes_the_review_task(client, db_session, sample_node):
    """Rejecting is the review, and reopening makes no new task."""
    from bouwmeester.models.task import Task

    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="imported"
    )
    task = Task(
        node_id=sample_node.id,
        title="Beoordeel motie: Test onderwerp",
        status="open",
        priority="hoog",
        parlementair_item_id=item.id,
    )
    db_session.add(task)
    await db_session.flush()

    resp = await client.put(f"/api/parlementair/imports/{item.id}/reject")
    assert resp.status_code == 200
    await db_session.refresh(task)
    assert task.status == "done"

    resp = await client.put(f"/api/parlementair/imports/{item.id}/reopen")
    assert resp.status_code == 200
    assert [t.status for t in await _tasks_of(db_session, item)] == ["done"]


# ---------------------------------------------------------------------------
# Nieuw, opgepakt, niet opgepakt
# ---------------------------------------------------------------------------


async def _found(client, stand):
    resp = await client.get(
        "/api/parlementair/imports", params={"status": stand, "limit": 500}
    )
    assert resp.status_code == 200, resp.text
    assert {row["stand"] for row in resp.json()} <= {stand}
    return {row["id"] for row in resp.json()}


async def test_what_nobody_picks_up_leaves_the_new_ones_by_itself(client, db_session):
    fresh = await _create_parlementair_item(db_session, status="imported")
    old = await _create_parlementair_item(db_session, status="imported")
    old.imported_at = datetime.now(UTC) - timedelta(days=31)
    # A date far away does not keep it there: then the list would fill up again.
    old.deadline = date.today() + timedelta(days=300)
    await db_session.flush()

    new = await _found(client, "nieuw")
    assert str(fresh.id) in new and str(old.id) not in new
    assert str(old.id) in await _found(client, "niet_opgepakt")
    both = await client.get(
        "/api/parlementair/imports", params={"status": "imported", "limit": 500}
    )
    assert {str(fresh.id), str(old.id)} <= {row["id"] for row in both.json()}
    queue = await client.get("/api/parlementair/review-queue")
    assert str(old.id) not in {row["id"] for row in queue.json()}


async def test_picking_up_makes_one_task(client, db_session, sample_person):
    item = await _create_parlementair_item(db_session, status="imported")
    item.imported_at = datetime.now(UTC) - timedelta(days=90)
    await db_session.flush()
    url = f"/api/parlementair/imports/{item.id}/oppakken"
    for _ in range(2):
        resp = await client.put(url, json={"person_id": str(sample_person.id)})
        assert resp.status_code == 200, resp.text
        assert resp.json()["stand"] == "opgepakt"
        assert resp.json()["opgepakt_door"]["id"] == str(sample_person.id)
    [task] = await _tasks_of(db_session, item)
    assert task.assignee_id == sample_person.id
    assert task.title == "Beoordeel motie: Test onderwerp"
    assert task.node_id is not None
    assert task.deadline >= date.today()
    assert str(item.id) in await _found(client, "opgepakt")
    assert str(item.id) not in await _found(client, "niet_opgepakt")


async def test_picking_up_takes_the_task_that_was_there(
    client, db_session, sample_node, sample_person
):
    from bouwmeester.models.task import Task

    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="imported"
    )
    db_session.add(
        Task(node_id=sample_node.id, title="Van vroeger", parlementair_item_id=item.id)
    )
    await db_session.flush()
    # On nobody's name: nobody picked it up.
    assert str(item.id) in await _found(client, "nieuw")
    await client.put(
        f"/api/parlementair/imports/{item.id}/oppakken",
        json={"person_id": str(sample_person.id)},
    )
    [task] = await _tasks_of(db_session, item)
    assert (task.title, task.assignee_id) == ("Van vroeger", sample_person.id)


async def test_picking_up_something_decided_is_refused(
    client, db_session, sample_person
):
    item = await _create_parlementair_item(db_session, status="rejected")
    resp = await client.put(
        f"/api/parlementair/imports/{item.id}/oppakken",
        json={"person_id": str(sample_person.id)},
    )
    assert resp.status_code == 409
    resp = await client.put(
        f"/api/parlementair/imports/{uuid.uuid4()}/oppakken",
        json={"person_id": str(sample_person.id)},
    )
    assert resp.status_code == 404


async def test_second_verdict_on_an_edge_is_refused(
    client, db_session, sample_node, second_node, sample_edge_type
):
    """A double click must not add the edge twice, and rejecting an approved
    proposal must not leave its edge behind."""
    item = await _create_parlementair_item(
        db_session, corpus_node_id=sample_node.id, status="imported"
    )
    se = await _create_suggested_edge(
        db_session, item.id, second_node.id, sample_edge_type.id
    )
    first = await client.put(f"/api/parlementair/edges/{se.id}/approve")
    assert first.status_code == 200
    for verdict in ("approve", "reject"):
        resp = await client.put(f"/api/parlementair/edges/{se.id}/{verdict}")
        assert resp.status_code == 409


async def test_list_imports_by_several_types(client, db_session):
    """?type=a&type=b returns both types and nothing else."""
    items = {}
    for item_type in ("motie", "toezegging", "kamervraag"):
        item = await _create_parlementair_item(db_session)
        item.type = item_type
        items[item_type] = str(item.id)
    await db_session.flush()
    resp = await client.get(
        "/api/parlementair/imports", params={"type": ["motie", "toezegging"]}
    )
    ids = {row["id"] for row in resp.json()}
    assert {items["motie"], items["toezegging"]} <= ids
    assert items["kamervraag"] not in ids


async def test_search_takes_a_percent_sign_literally(client, db_session):
    """A % in the search is a character, not a wildcard for everything."""
    hit = await _create_parlementair_item(db_session)
    hit.onderwerp = "Doel van 95% bereikt"
    miss = await _create_parlementair_item(db_session)
    miss.onderwerp = "Doel van 95 procent bereikt"
    await db_session.flush()
    resp = await client.get("/api/parlementair/imports", params={"search": "95% b"})
    ids = {row["id"] for row in resp.json()}
    assert str(hit.id) in ids
    assert str(miss.id) not in ids


async def test_reopened_toezegging_keeps_its_status(client, db_session):
    """The status the Kamer gave is in extra_data and must survive a reopen."""
    from bouwmeester.models.politieke_input import PolitiekeInput

    item = await _create_parlementair_item(db_session, status="out_of_scope")
    item.type = "toezegging"
    item.extra_data = {"status": "Voldaan"}
    await db_session.flush()
    resp = await client.put(f"/api/parlementair/imports/{item.id}/reopen")
    assert resp.status_code == 200
    pi = await db_session.get(PolitiekeInput, uuid.UUID(resp.json()["corpus_node_id"]))
    assert pi.status == "voldaan"
