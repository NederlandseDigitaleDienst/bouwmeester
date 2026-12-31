"""Who gets a notification, and from whom it seems to come."""

import uuid

import pytest
from sqlalchemy import select

from bouwmeester.models.mention import Mention
from bouwmeester.models.notification import Notification
from bouwmeester.models.resource_permission import ResourcePermission


async def _notifications(db, person_id, type_) -> list[Notification]:
    stmt = select(Notification).where(
        Notification.person_id == person_id, Notification.type == type_
    )
    return list((await db.execute(stmt)).scalars().all())


def _mention(person) -> str:
    return f"Kijk jij mee [@{person.naam}](user:{person.id})?"


async def test_task_mention_comes_from_the_writer(
    client, db_session, sample_task, sample_person, second_person, third_person
):
    """Not from the assignee, who only does the work."""
    resp = await client.put(
        f"/api/tasks/{sample_task.id}",
        params={"actor_id": str(third_person.id)},
        json={"description": _mention(second_person), "assignee_id": None},
    )
    assert resp.status_code == 200
    (melding,) = await _notifications(db_session, second_person.id, "mention")
    assert melding.sender_id == third_person.id


async def test_node_mention_has_a_sender_and_skips_the_writer(
    client, db_session, sample_node, second_person, third_person
):
    resp = await client.put(
        f"/api/nodes/{sample_node.id}",
        params={"actor_id": str(third_person.id)},
        json={"description": _mention(second_person) + _mention(third_person)},
    )
    assert resp.status_code == 200
    (melding,) = await _notifications(db_session, second_person.id, "mention")
    assert melding.sender_id == third_person.id
    assert await _notifications(db_session, third_person.id, "mention") == []


@pytest.mark.parametrize(
    ("payload", "left"), [({"description": None}, 0), ({"title": "Anders"}, 1)]
)
async def test_mentions_follow_the_text(
    client, db_session, sample_node, second_person, payload, left
):
    """Emptying the text removes them; a change without text does not."""
    url = f"/api/nodes/{sample_node.id}"
    await client.put(url, json={"description": _mention(second_person)})
    assert (await client.put(url, json=payload)).status_code == 200
    stmt = select(Mention).where(Mention.source_id == sample_node.id)
    assert len((await db_session.execute(stmt)).scalars().all()) == left


async def test_reassigning_does_not_notify_yourself(
    client, db_session, sample_task, sample_person, second_person
):
    assert sample_task.assignee_id == sample_person.id
    resp = await client.put(
        f"/api/tasks/{sample_task.id}",
        params={"actor_id": str(sample_person.id)},
        json={"assignee_id": str(second_person.id)},
    )
    assert resp.status_code == 200
    assert await _notifications(db_session, sample_person.id, "task_reassigned") == []
    assert len(await _notifications(db_session, second_person.id, "task_assigned")) == 1


async def test_node_update_notifies_once_per_person(
    client, db_session, sample_node, sample_person, second_person
):
    for rol in ("eigenaar", "adviseur"):
        db_session.add(
            ResourcePermission(
                id=uuid.uuid4(),
                person_id=second_person.id,
                resource_type="corpus_node",
                resource_id=sample_node.id,
                rol=rol,
            )
        )
    await db_session.flush()
    await client.put(
        f"/api/nodes/{sample_node.id}",
        params={"actor_id": str(sample_person.id)},
        json={"title": "Nieuwe titel"},
    )
    assert len(await _notifications(db_session, second_person.id, "node_updated")) == 1
