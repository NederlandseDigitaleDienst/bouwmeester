"""Deleting a thing takes along what names it without a foreign key."""

import uuid

import pytest
from sqlalchemy import func, select

from bouwmeester.core.database import Base
from bouwmeester.models.github_link import GitHubLink
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_attachment import LeadAttachment
from bouwmeester.models.mattermost_channel_link import MattermostChannelLink
from bouwmeester.models.mattermost_lidmaatschap import MattermostLidmaatschap
from bouwmeester.models.parlementair_abonnement import ParlementairAbonnement
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.signaalcontext import Signaalcontext
from bouwmeester.models.stakeholder_assessment import StakeholderAssessment
from bouwmeester.services.loose_ends import KEPT, POINTERS


def _pointers_at(kind: str, id: uuid.UUID, person_id: uuid.UUID) -> list:
    """One row of every table that can point at an initiatief or a lead."""
    rows = [
        ResourcePermission(
            person_id=person_id, resource_type=kind, resource_id=id, rol="viewer"
        ),
        GitHubLink(
            scope_type=kind,
            scope_id=id,
            url="https://github.com/a/b",
            link_type="repo",
            owner="a",
            repo="b",
        ),
        MattermostChannelLink(
            scope_type=kind,
            scope_id=id,
            channel_id=uuid.uuid4().hex[:26],
            channel_name="k",
            channel_display_name="K",
        ),
        ParlementairAbonnement(
            scope_type=kind, scope_id=id, term="Term", term_genormaliseerd="term"
        ),
        Signaalcontext(scope_type=kind, scope_id=id, tekst="Waar het om gaat"),
    ]
    if kind == "initiatief":
        rows.append(
            StakeholderAssessment(person_id=person_id, scope_type=kind, scope_id=id)
        )
    return rows


async def _left(db, ids) -> dict[str, int]:
    """How many rows still point at these ids, per table that has any."""
    counts = {}
    for _, id_column in POINTERS:
        n = await db.scalar(
            select(func.count()).select_from(id_column.class_).where(id_column.in_(ids))
        )
        if n:
            counts[id_column.class_.__tablename__] = n
    return counts


def test_every_table_without_a_foreign_key_is_decided_about():
    known = {kind.class_ for kind, _ in POINTERS} | KEPT
    polymorphic = {
        mapper.class_
        for mapper in Base.registry.mappers
        if {"scope_type", "scope_id"} <= set(mapper.columns.keys())
        or {"resource_type", "resource_id"} <= set(mapper.columns.keys())
    }
    assert polymorphic == known


@pytest.fixture
def deleted_files(monkeypatch):
    gone: list[str] = []

    async def delete_blob(pad):
        gone.append(pad)

    monkeypatch.setattr("bouwmeester.core.storage.delete_blob", delete_blob)
    monkeypatch.setattr("bouwmeester.api.routes.leads.delete_blob", delete_blob)
    return gone


async def _with_a_lead(db, person_id) -> tuple[uuid.UUID, uuid.UUID]:
    initiatief = Initiatief(naam="Gaat weg")
    db.add(initiatief)
    await db.flush()
    lead = Lead(title="Gaat mee", initiatief_id=initiatief.id)
    db.add(lead)
    await db.flush()
    db.add(LeadAttachment(lead_id=lead.id, bestandsnaam="a.pdf", pad="leads/a.pdf"))
    db.add_all(_pointers_at("initiatief", initiatief.id, person_id))
    db.add_all(_pointers_at("lead", lead.id, person_id))
    await db.flush()
    return initiatief.id, lead.id


async def test_an_initiatief_takes_everything_along(
    client, db_session, sample_person, deleted_files
):
    ids = await _with_a_lead(db_session, sample_person.id)
    assert len(await _left(db_session, ids)) == 6
    resp = await client.delete(f"/api/initiatieven/{ids[0]}")
    assert resp.status_code == 204, resp.text
    assert await _left(db_session, ids) == {}
    assert deleted_files == ["leads/a.pdf"]


async def test_a_lead_takes_only_its_own_along(
    client, db_session, sample_person, deleted_files
):
    initiatief_id, lead_id = await _with_a_lead(db_session, sample_person.id)
    resp = await client.delete(f"/api/leads/{lead_id}")
    assert resp.status_code == 204, resp.text
    assert await _left(db_session, [lead_id]) == {}
    assert len(await _left(db_session, [initiatief_id])) == 6
    assert deleted_files == ["leads/a.pdf"]


async def test_an_onderwerp_takes_its_belanghebbenden_along(
    client, db_session, sample_node, sample_person
):
    node_id = sample_node.id
    db_session.add(
        StakeholderAssessment(
            person_id=sample_person.id, scope_type="corpus_node", scope_id=node_id
        )
    )
    await db_session.flush()
    resp = await client.delete(f"/api/nodes/{node_id}")
    assert resp.status_code == 204, resp.text
    assert await _left(db_session, [node_id]) == {}


async def test_a_samenwerkingsverband_takes_its_channels_along(client, db_session):
    from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband

    verband = Samenwerkingsverband(naam="Gaat weg", type="werkgroep")
    db_session.add(verband)
    await db_session.flush()
    verband_id = verband.id
    db_session.add(
        MattermostLidmaatschap(
            scope_type="samenwerkingsverband",
            scope_id=verband_id,
            team_id="t",
            channel_ids=[],
        )
    )
    await db_session.flush()
    resp = await client.delete(f"/api/samenwerkingsverbanden/{verband_id}")
    assert resp.status_code == 204, resp.text
    assert await _left(db_session, [verband_id]) == {}
