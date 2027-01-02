"""Which subjects let a stuk in, and the second look at what fell outside.

The stukken here are of type "motie"; the tags have names of their own, so
that what else is in the test database never matches.
"""

import uuid
from datetime import UTC, date, datetime, timedelta
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import func, select

from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.notification import Notification
from bouwmeester.models.parlementair_item import ParlementairItem, SuggestedEdge
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.tag import NodeTag, Tag
from bouwmeester.services.import_strategies.base import FetchedItem
from bouwmeester.services.import_strategies.registry import get_strategy
from bouwmeester.services.llm.base import TagExtractionResult
from bouwmeester.services.parlementair_import_service import ParlementairImportService

GET_LLM = "bouwmeester.services.parlementair_import_service.get_llm_service"


@pytest.fixture(autouse=True)
async def empty_shelf(db_session):
    """No stukken from a seed: they would take the places of a round."""
    for item in await db_session.scalars(
        select(ParlementairItem).where(ParlementairItem.status == "out_of_scope")
    ):
        await db_session.delete(item)
    await db_session.flush()


async def _tag(db, *, parent=None) -> Tag:
    tag = Tag(
        name=f"tag-{uuid.uuid4().hex[:8]}", parent_id=parent.id if parent else None
    )
    db.add(tag)
    await db.flush()
    return tag


async def _subject(db, *tags, since=None, **fields) -> CorpusNode:
    node = CorpusNode(title="Onderwerp", node_type="dossier", **fields)
    db.add(node)
    await db.flush()
    for tag in tags:
        link = NodeTag(node_id=node.id, tag_id=tag.id)
        if since:
            link.created_at = since
        db.add(link)
    await db.flush()
    return node


async def _outside(db, *tags, age=timedelta(days=1), **fields) -> ParlementairItem:
    nummer = uuid.uuid4().hex[:8]
    item = ParlementairItem(
        zaak_id=f"zaak-{nummer}",
        zaak_nummer=nummer,
        titel="Motie",
        onderwerp="Verzoekt de regering iets te doen",
        bron="tweede_kamer",
        **{
            "type": "motie",
            "status": "out_of_scope",
            "matched_tags": [t.name for t in tags],
            "created_at": datetime.now(UTC) - age,
            **fields,
        },
    )
    db.add(item)
    await db.flush()
    return item


def _llm(*tags):
    llm = AsyncMock()
    llm.extract_tags.return_value = TagExtractionResult(
        matched_tags=[t.name for t in tags], suggested_new_tags=[], samenvatting="S"
    )
    return llm


async def _second_look(db, llm=None) -> int:
    with patch(GET_LLM, new=AsyncMock(return_value=llm)):
        return await ParlementairImportService(db)._second_look(get_strategy("motie"))


async def _matches(db, *tags) -> list[uuid.UUID]:
    service = ParlementairImportService(db)
    found = await service._find_matching_nodes([t.name for t in tags])
    return [m["node"].id for m in found]


# --- Which subjects match ---


async def test_one_shared_tag_is_enough(db_session):
    """However many tags the model gave: more of them never costs a match."""
    shared, *others = [await _tag(db_session) for _ in range(5)]
    node = await _subject(db_session, shared)
    assert await _matches(db_session, shared, *others) == [node.id]


async def test_only_the_parent_in_common_still_takes_half(db_session):
    parent = await _tag(db_session)
    child = await _tag(db_session, parent=parent)
    other = await _tag(db_session)
    node = await _subject(db_session, parent)
    assert await _matches(db_session, child) == [node.id]
    assert await _matches(db_session, child, other) == []


async def test_a_finished_subject_lets_nothing_in(db_session):
    tag = await _tag(db_session)
    today = date.today()
    for closed in (
        {"status": "afgerond"},
        {"status": "afgewezen"},
        {"geldig_tot": today},
    ):
        await _subject(db_session, tag, **closed)
    assert await _matches(db_session, tag) == []

    still_open = [
        await _subject(db_session, tag, **fields)
        for fields in (
            {"status": "gekozen"},
            {"status": "gepauzeerd"},
            {"geldig_tot": today + timedelta(days=1)},
        )
    ]
    assert set(await _matches(db_session, tag)) == {n.id for n in still_open}


# --- EZK ---


@pytest.mark.parametrize(
    ("ministerie", "touches_corpus", "status"),
    [
        ("Binnenlandse Zaken en Koninkrijksrelaties", False, "imported"),
        ("Economische Zaken en Klimaat", False, "out_of_scope"),
        ("Economische Zaken en Klimaat", True, "imported"),
    ],
)
async def test_toezegging_of_ezk_needs_the_corpus(
    db_session, ministerie, touches_corpus, status
):
    tag = await _tag(db_session)
    if touches_corpus:
        await _subject(db_session, tag)
    item = FetchedItem(
        zaak_id=f"toez-{uuid.uuid4().hex[:8]}",
        zaak_nummer="TZ1",
        titel="T",
        onderwerp="O",
        ministerie=ministerie,
    )
    service = ParlementairImportService(db_session)
    with patch(GET_LLM, new=AsyncMock(return_value=_llm(tag))):
        await service._process_item(item, get_strategy("toezegging"))
    stored = await service.import_repo.get_by_zaak_id(item.zaak_id)
    assert stored.status == status


# --- The second look ---


async def test_takes_in_what_matches_now(db_session, sample_person):
    tag = await _tag(db_session)
    item = await _outside(db_session, tag)
    node = await _subject(db_session, tag)
    db_session.add(
        ResourcePermission(
            person_id=sample_person.id,
            resource_type="corpus_node",
            resource_id=node.id,
            rol="eigenaar",
        )
    )
    await db_session.flush()
    before = await db_session.scalar(select(func.count(Notification.id)))

    assert await _second_look(db_session) == 1

    assert item.status == "imported"
    assert item.corpus_node_id is not None
    assert datetime.now(UTC) - item.imported_at < timedelta(minutes=1)
    edges = await db_session.scalars(
        select(SuggestedEdge.target_node_id).where(
            SuggestedEdge.parlementair_item_id == item.id
        )
    )
    assert list(edges) == [node.id]
    # Older stukken, perhaps many at once: nobody hears about each of them.
    assert await db_session.scalar(select(func.count(Notification.id))) == before


async def test_leaves_what_a_person_rejected_and_what_is_old(db_session):
    tag = await _tag(db_session)
    await _subject(db_session, tag)
    rejected = await _outside(db_session, tag, status="rejected")
    old = await _outside(db_session, tag, age=timedelta(days=91))
    assert await _second_look(db_session, _llm(tag)) == 0
    assert (rejected.status, old.status) == ("rejected", "out_of_scope")


async def test_model_judges_again_once_when_the_corpus_has_a_new_tag(db_session):
    new = await _tag(db_session)
    await _subject(db_session, new)
    item = await _outside(db_session)
    other = await _tag(db_session)

    llm = _llm(other)
    assert await _second_look(db_session, llm) == 0
    assert item.status == "out_of_scope"
    assert item.matched_tags == [other.name]
    assert new.name in llm.extract_tags.call_args.kwargs["bestaande_tags"]

    # Nothing changed since, so it is not asked again.
    await _second_look(db_session, llm)
    assert llm.extract_tags.await_count == 1


async def test_model_judges_again_and_finds_it(db_session):
    new = await _tag(db_session)
    await _subject(db_session, new)
    item = await _outside(db_session)
    assert await _second_look(db_session, _llm(new)) == 1
    assert item.status == "imported"


async def test_model_that_fails_leaves_it_for_the_next_round(db_session):
    new = await _tag(db_session)
    await _subject(db_session, new)
    item = await _outside(db_session)
    llm = _llm(new)
    llm.extract_tags.side_effect = RuntimeError("away")
    assert await _second_look(db_session, llm) == 0
    assert await _second_look(db_session, None) == 0
    assert await _second_look(db_session, _llm(new)) == 1
    assert item.status == "imported"


async def test_a_round_takes_a_few(db_session, monkeypatch):
    module = "bouwmeester.services.parlementair_import_service"
    monkeypatch.setattr(f"{module}.SECOND_LOOK_TAKEN_IN", 2)
    tag = await _tag(db_session)
    await _subject(db_session, tag)
    for _ in range(3):
        await _outside(db_session, tag)
    assert await _second_look(db_session) == 2
    assert await _second_look(db_session) == 1


async def test_what_a_search_term_brings_in_has_no_second_look(db_session):
    tag = await _tag(db_session)
    await _subject(db_session, tag)
    item = await _outside(db_session, tag, type="tkconv_document")
    service = ParlementairImportService(db_session)
    assert await service._second_look(get_strategy("tkconv_document")) == 0
    assert item.status == "out_of_scope"


# --- Which tags the model gets to choose from ---


async def test_tags_of_stukken_do_not_push_out_those_of_the_corpus(db_session):
    """The prompt holds 200 names, so what decides has to come first."""
    subject, closed, of_stuk = [await _tag(db_session) for _ in range(3)]
    root = await _tag(db_session)
    child = await _tag(db_session, parent=root)
    await _subject(db_session, subject)
    await _subject(db_session, closed, status="afgerond")
    stuk = CorpusNode(title="Motie", node_type="politieke_input")
    db_session.add(stuk)
    await db_session.flush()
    db_session.add(NodeTag(node_id=stuk.id, tag_id=of_stuk.id))
    await db_session.flush()

    names = await ParlementairImportService(db_session)._tags_to_choose_from()

    assert names.index(subject.name) < names.index(child.name)
    assert root.name in names
    assert not {closed.name, of_stuk.name} & set(names)
    assert len(names) == len(set(names))
