"""Leads samenvoegen: de bron verdwijnt, wat eraan hing verhuist mee."""

import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from bouwmeester.models.github_link import GitHubLink
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_activity import LeadActivity
from bouwmeester.models.lead_attachment import LeadAttachment
from bouwmeester.models.lead_update import LeadUpdatePost
from bouwmeester.models.mattermost_channel_link import MattermostChannelLink
from bouwmeester.models.notification import Notification
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.repositories.lead_column import LeadColumnRepository

SLUG = "samenvoegen"


@pytest.fixture
async def leads(db_session):
    """Twee leads van één initiatief met een publieke pagina: bron en doel."""
    init = Initiatief(id=uuid.uuid4(), naam="Init", slug=SLUG, public_page_enabled=True)
    db_session.add(init)
    await db_session.flush()
    await LeadColumnRepository(db_session).seed_defaults(init.id)
    bron, doel = (
        Lead(id=uuid.uuid4(), title=t, stage="follow_up", initiatief_id=init.id)
        for t in ("Bron", "Doel")
    )
    db_session.add_all([bron, doel])
    await db_session.flush()
    return bron, doel


async def _merge(client, bron_id, doel_id):
    resp = await client.post(
        "/api/leads/merge",
        json={"source_id": str(bron_id), "target_id": str(doel_id)},
    )
    assert resp.status_code == 200, resp.text


async def _van(db_session, model, lead_id):
    stmt = select(model).where(model.lead_id == lead_id)
    return list((await db_session.execute(stmt)).scalars())


async def test_alles_verhuist_mee(client, db_session, leads, sample_person):
    bron, doel = leads
    bron_id, doel_id = bron.id, doel.id
    person_id = sample_person.id
    url = "https://github.com/example/repo"
    db_session.add_all(
        [
            LeadUpdatePost(lead_id=bron_id, titel="Concept", body_internal="intern"),
            LeadUpdatePost(
                lead_id=bron_id, titel="Verstuurd", published_at=datetime.now(UTC)
            ),
            LeadActivity(lead_id=bron_id, content="Notitie", activity_type="note"),
            LeadAttachment(
                lead_id=bron_id, soort="link", bestandsnaam="x", url="https://e.nl"
            ),
            *(
                GitHubLink(
                    scope_type="lead",
                    scope_id=lead_id,
                    url=u,
                    link_type="repo",
                    owner="example",
                    repo="repo",
                )
                for lead_id, u in (
                    (bron_id, url),
                    (bron_id, url + "2"),
                    (doel_id, url),
                )
            ),
            MattermostChannelLink(
                channel_id="k" * 26,
                channel_name="k",
                channel_display_name="k",
                scope_type="lead",
                scope_id=bron_id,
            ),
            Notification(
                person_id=person_id,
                type="lead_assigned",
                title="Je bent toegewezen",
                related_lead_id=bron_id,
            ),
        ]
    )
    await db_session.flush()
    db_session.expire_all()
    await _merge(client, bron_id, doel_id)
    db_session.expire_all()

    assert await db_session.get(Lead, bron_id) is None
    updates = await _van(db_session, LeadUpdatePost, doel_id)
    assert {u.titel: u.published_at is not None for u in updates} == {
        "Concept": False,
        "Verstuurd": True,
    }
    notities = {a.content for a in await _van(db_session, LeadActivity, doel_id)}
    assert {"Notitie", "Samengevoegd met lead: Bron"} <= notities
    assert len(await _van(db_session, LeadAttachment, doel_id)) == 1

    links = (
        (
            await db_session.execute(
                select(GitHubLink).where(GitHubLink.scope_id.in_([bron_id, doel_id]))
            )
        )
        .scalars()
        .all()
    )
    assert sorted((g.scope_id, g.url) for g in links) == [
        (doel_id, url),
        (doel_id, url + "2"),
    ]
    kanaal = (
        await db_session.execute(
            select(MattermostChannelLink).where(
                MattermostChannelLink.channel_id == "k" * 26
            )
        )
    ).scalar_one()
    assert kanaal.scope_id == doel_id
    melding = (
        await db_session.execute(
            select(Notification).where(Notification.person_id == person_id)
        )
    ).scalar_one()
    assert melding.related_lead_id == doel_id


@pytest.mark.parametrize("bron_ook_publiek", [False, True])
async def test_samenvoegen_zet_niets_nieuws_buiten(
    client, db_session, leads, bron_ook_publiek
):
    """Een update van een lead die niet buiten stond, verschijnt niet ineens
    op de publieke pagina; stond de bron er wel, dan blijft hij staan."""
    bron, doel = leads
    bron_id, doel_id = bron.id, doel.id
    for lead in (bron, doel) if bron_ook_publiek else (doel,):
        lead.public_visible = True
        lead.public_title = "Voor buiten"
    db_session.add(
        LeadUpdatePost(
            lead_id=bron_id,
            titel="U",
            body_public="Publieke tekst",
            published_at=datetime.now(UTC),
        )
    )
    await db_session.flush()
    db_session.expire_all()
    await _merge(client, bron_id, doel_id)
    db_session.expire_all()

    resp = await client.get(f"/api/public/initiatieven/by-slug/{SLUG}")
    assert resp.status_code == 200, resp.text
    assert ("Publieke tekst" in resp.text) is bron_ook_publiek
    [update] = await _van(db_session, LeadUpdatePost, doel_id)
    assert (update.published_at is not None) is bron_ook_publiek
    assert update.body_public == "Publieke tekst"
    [notitie] = await _van(db_session, LeadActivity, doel_id)
    assert ("weer concept" in notitie.content) is not bron_ook_publiek


async def test_dubbele_contacten_vallen_samen(client, db_session, leads, sample_person):
    bron, doel = leads
    bron_id, doel_id = bron.id, doel.id
    person_id = sample_person.id
    for lead_id, rol in (
        (bron_id, "betrokken"),
        (bron_id, "opdrachtgever"),
        (doel_id, "betrokken"),
    ):
        resp = await client.post(
            f"/api/leads/{lead_id}/contacts",
            json={"person_id": str(person_id), "rol": rol},
        )
        assert resp.status_code == 201, resp.text
    await _merge(client, bron_id, doel_id)
    db_session.expire_all()
    rijen = (
        await db_session.execute(
            select(ResourcePermission.resource_id, ResourcePermission.rol).where(
                ResourcePermission.person_id == person_id,
                ResourcePermission.resource_type == "lead",
            )
        )
    ).all()
    assert sorted(map(tuple, rijen)) == [
        (doel_id, "betrokken"),
        (doel_id, "opdrachtgever"),
    ]


async def test_lead_verwijderen_maakt_het_kanaal_vrij(client, db_session, leads):
    bron, _ = leads
    db_session.add(
        MattermostChannelLink(
            channel_id="k" * 26,
            channel_name="k",
            channel_display_name="k",
            scope_type="lead",
            scope_id=bron.id,
        )
    )
    await db_session.flush()
    resp = await client.delete(f"/api/leads/{bron.id}")
    assert resp.status_code == 204, resp.text
    links = (
        (
            await db_session.execute(
                select(MattermostChannelLink).where(
                    MattermostChannelLink.channel_id == "k" * 26
                )
            )
        )
        .scalars()
        .all()
    )
    assert links == []


async def test_lead_met_zichzelf_samenvoegen_kan_niet(client, db_session, leads):
    bron_id = leads[0].id
    resp = await client.post(
        "/api/leads/merge",
        json={"source_id": str(bron_id), "target_id": str(bron_id)},
    )
    assert resp.status_code in (400, 422), resp.text
    assert (await client.get(f"/api/leads/{bron_id}")).status_code == 200
