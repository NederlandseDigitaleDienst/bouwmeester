"""Wie iets niet mag zien, krijgt er ook geen melding over.

De melding gaat naar een ander dan wie iets doet, dus tellen de ogen van de
ontvanger (``NotificationService.send``).
"""

import pytest
from sqlalchemy import func, select

from bouwmeester.core.visibility import view_as
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.lead import Lead
from bouwmeester.models.notification import Notification
from bouwmeester.models.opdracht import Opdracht
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.task import Task
from bouwmeester.schema.notification import NotificationCreate
from bouwmeester.services.mattermost_service import MattermostService
from bouwmeester.services.notification_service import NotificationService
from tests.factories import as_request, make_org, make_person, place


@pytest.fixture
async def world(db_session):
    """Een buitenstaander die betrokken is bij een node die hij niet ziet."""
    own = await make_org(db_session, "Eigen")
    elsewhere = await make_org(db_session, "Elders")
    outsider = await make_person(db_session, "Buitenstaander")
    insider = await make_person(db_session, "Collega")
    actor = await make_person(db_session, "Doener")
    await place(db_session, outsider, own)
    await place(db_session, insider, elsewhere)
    hidden = CorpusNode(
        title="GEHEIM", node_type="dossier", organisatie_eenheid_id=elsewhere.id
    )
    open_node = CorpusNode(title="Open", node_type="dossier")
    db_session.add_all([hidden, open_node])
    await db_session.flush()
    db_session.add_all(
        ResourcePermission(
            person_id=person.id,
            resource_type="corpus_node",
            resource_id=node.id,
            rol="betrokken",
        )
        for person in (outsider, insider)
        for node in (hidden, open_node)
    )
    await db_session.flush()
    return {
        "outsider": outsider,
        "insider": insider,
        "actor": actor,
        "hidden": hidden,
        "open": open_node,
        "elsewhere": elsewhere,
    }


async def _received(db, person) -> list[Notification]:
    stmt = select(Notification).where(Notification.person_id == person.id)
    return list((await db.scalars(stmt)).all())


async def test_node_update_only_reaches_who_sees_the_node(db_session, world):
    service = NotificationService(db_session)
    await service.notify_node_updated(world["hidden"], world["actor"])
    assert not await _received(db_session, world["outsider"])
    assert len(await _received(db_session, world["insider"])) == 1
    await service.notify_node_updated(world["open"], world["actor"])
    assert len(await _received(db_session, world["outsider"])) == 1


async def test_edge_names_both_ends_so_both_must_be_visible(db_session, world):
    await NotificationService(db_session).notify_edge_created(
        world["open"], world["hidden"]
    )
    assert not await _received(db_session, world["outsider"])
    assert len(await _received(db_session, world["insider"])) == 1


async def test_kamerstuk_names_a_node_the_receiver_sees(db_session, world):
    item = CorpusNode(title="Motie", node_type="politieke_input")
    db_session.add(item)
    await db_session.flush()
    await NotificationService(db_session).notify_parlementair_item_imported(
        item, [world["hidden"], world["open"]]
    )
    (received,) = await _received(db_session, world["outsider"])
    assert "Open" in received.message
    assert "GEHEIM" not in received.message


async def test_own_task_on_a_hidden_node_comes_without_the_link(db_session, world):
    task = Task(
        title="Mijn taak",
        node_id=world["hidden"].id,
        assignee_id=world["outsider"].id,
        organisatie_eenheid_id=world["elsewhere"].id,
    )
    db_session.add(task)
    await db_session.flush()
    await NotificationService(db_session).notify_task_assigned(task, world["outsider"])
    (received,) = await _received(db_session, world["outsider"])
    assert received.related_task_id == task.id
    assert received.related_node_id is None


async def test_losing_a_task_is_told_without_its_title(db_session, world):
    task = Task(
        title="GEHEIM",
        node_id=world["hidden"].id,
        assignee_id=world["insider"].id,
        organisatie_eenheid_id=world["elsewhere"].id,
    )
    db_session.add(task)
    await db_session.flush()
    await NotificationService(db_session).notify_task_reassigned(
        task, world["outsider"].id, world["insider"]
    )
    (received,) = await _received(db_session, world["outsider"])
    assert received.title == "Een taak van je is overgedragen aan Collega."
    assert "GEHEIM" not in received.message
    assert received.related_task_id is None


async def test_opdracht_counts_itself_not_only_its_instrument(db_session, world):
    opdracht = Opdracht(
        titel="GEHEIM",
        type="opdracht",
        begrotingsjaar=2026,
        instrument_id=world["open"].id,
        opdrachtgever_id=world["elsewhere"].id,
    )
    db_session.add(opdracht)
    await db_session.flush()
    await NotificationService(db_session).notify_opdracht_assigned(opdracht)
    assert not await _received(db_session, world["outsider"])
    assert len(await _received(db_session, world["insider"])) == 1


async def test_lead_of_another_initiatief_gives_no_message(db_session, world):
    initiatief = Initiatief(naam="Besloten", slug="besloten")
    db_session.add(initiatief)
    await db_session.flush()
    lead = Lead(title="GEHEIM", initiatief_id=initiatief.id)
    db_session.add(lead)
    await db_session.flush()
    data = NotificationCreate(
        person_id=world["outsider"].id,
        type="lead_activity_added",
        title="GEHEIM",
        message="GEHEIM",
        related_lead_id=lead.id,
    )
    assert await NotificationService(db_session).send(data) is None


async def test_message_goes_when_the_right_to_see_it_goes(db_session, world):
    """Een oude melding noemt de titel nog, dus telt wat iemand nu mag zien."""
    outsider = world["outsider"]
    await NotificationService(db_session).notify_node_updated(
        world["open"], world["actor"]
    )
    count = (
        select(func.count())
        .select_from(Notification)
        .where(Notification.person_id == outsider.id)
    )
    world["open"].organisatie_eenheid_id = world["elsewhere"].id
    await db_session.flush()
    assert await db_session.scalar(count) == 1
    with as_request(db_session):
        await view_as(db_session, outsider)
        assert await db_session.scalar(count) == 0


async def test_shared_channel_does_not_name_the_node(db_session, monkeypatch):
    """In het gedeelde kanaal leest iedereen mee: alleen het Kamerstuk zelf."""
    service = MattermostService(db_session)
    sent = []

    async def _enabled():
        return True

    async def _send(channel_id, text, props=None):
        sent.append((text, props))
        return "post"

    monkeypatch.setattr(service, "is_enabled", _enabled)
    monkeypatch.setattr(service, "_cfg", lambda key: "kanaal")
    monkeypatch.setattr(service, "send_channel_message", _send)
    await service.send_notification(
        Notification(
            type="politieke_input_imported",
            title="Nieuwe aangenomen motie: Motie",
            message="Mogelijk relevant voor 'GEHEIM'.",
        )
    )
    assert "Motie" in str(sent)
    assert "GEHEIM" not in str(sent)
