"""Nobody gets to see more than ``core/visibility.py`` allows, on any route.

Two halves.  The first checks the mechanism: every table has a decision, and a
query that would get past the rules is refused.  The second asks the whole
application for things the caller may not see.  ``tests/secret_world.py`` puts a
hidden row in every table; the outsider has the widest rights a person can have
without a system-wide role, but in another eenheid.  Every route runs with the
ids of the hidden rows and no answer may contain their text.  A new table or
route is covered without anyone adding it here.
"""

import re
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import get_args

import httpx
import pytest
from fastapi.routing import APIRoute
from sqlalchemy import func, select, text, true, union_all, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from bouwmeester.api import routes
from bouwmeester.api.routes.tasks import _onderliggende_ids
from bouwmeester.core.auth import get_optional_user
from bouwmeester.core.database import Base, get_db, request_session
from bouwmeester.core.initiatief_context import InitiatiefContext
from bouwmeester.core.org_context import OrgContext
from bouwmeester.core.visibility import (
    OPEN_MODELS,
    RESTRICTED_MODELS,
    NoViewerError,
    RawSqlError,
    Viewer,
    models_without_a_decision,
    set_viewer,
    unrestricted,
    view_as,
)
from bouwmeester.models.casus import Casus
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.edge import Edge
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.issue import Issue
from bouwmeester.models.lead import Lead
from bouwmeester.models.lead_node import LeadNode
from bouwmeester.models.mattermost_channel_link import MattermostChannelLink
from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.opdracht import Opdracht, OpdrachtNode
from bouwmeester.models.person import Person
from bouwmeester.models.task import Task
from bouwmeester.models.whitelist_email import WhitelistEmail
from bouwmeester.services.chat_service import _READ_TOOLS, _execute_read_tool
from bouwmeester.services.mattermost_slash_service import MattermostSlashService
from tests.factories import (
    as_request,
    grant_role,
    make_org,
    make_person,
    place,
    turn_on_opdrachten,
)
from tests.secret_world import MARKER, build_secret_world

# ---------------------------------------------------------------------------
# The mechanism
# ---------------------------------------------------------------------------


def test_every_table_has_a_decision(_test_app):
    """A new table needs a rule, or a reason why everyone may read it."""
    assert not models_without_a_decision(), (
        "Geef deze tabellen een regel in _RULES of een reden in OPEN_MODELS "
        "(core/visibility.py)."
    )


def test_decisions_are_about_existing_tables(_test_app):
    ruled = {model.__tablename__ for model in RESTRICTED_MODELS}
    assert not ruled & set(OPEN_MODELS)
    assert not set(OPEN_MODELS) - set(Base.metadata.tables)


async def test_query_without_a_viewer_is_refused(db_session):
    with as_request(db_session), pytest.raises(NoViewerError, match="lead"):
        await db_session.execute(select(Lead.title))


async def test_query_on_an_open_table_needs_no_viewer(db_session):
    with as_request(db_session):
        await db_session.execute(select(Person.naam).limit(1))


def _nobody() -> Viewer:
    return Viewer(
        org=OrgContext(person_id=uuid.uuid4(), is_authenticated=True),
        initiatief=InitiatiefContext(is_authenticated=True),
    )


async def test_raw_sql_on_a_restricted_table_is_refused(db_session):
    with as_request(db_session):
        set_viewer(db_session, _nobody())
        with pytest.raises(RawSqlError, match="lead"):
            await db_session.execute(text("SELECT title FROM lead"))
        with pytest.raises(RawSqlError, match="lead"):
            await db_session.execute(select(Lead.__table__.c.title))
        await db_session.execute(text("SELECT naam FROM person LIMIT 1"))


def test_looking_past_the_rules_needs_a_reason(db_session):
    with pytest.raises(ValueError), unrestricted(db_session, ""):
        pass


@pytest.fixture
async def hidden_lead(db_session):
    initiatief = Initiatief(naam="Verborgen", slug="verborgen")
    db_session.add(initiatief)
    await db_session.flush()
    lead = Lead(title="Verborgen lead", initiatief_id=initiatief.id)
    db_session.add(lead)
    await db_session.flush()
    return lead


_ALIAS = aliased(Lead)


@pytest.mark.parametrize(
    "build",
    [
        lambda: select(Lead.id),
        lambda: select(_ALIAS.id),
        lambda: select(Lead.id).join(Lead.initiatief),
        lambda: union_all(select(Lead.id), select(CorpusNode.id)),
        lambda: select(union_all(select(Lead.id), select(Task.id)).subquery().c.id),
        lambda: select(select(Lead.id).cte().c.id),
        lambda: select(Initiatief.id).where(Initiatief.leads.any()),
        lambda: select(Person.id).where(select(Lead.id).exists()),
    ],
    ids=["plain", "alias", "join", "union", "subquery", "cte", "any", "exists"],
)
async def test_every_shape_of_query_is_filtered(db_session, hidden_lead, build):
    db_session.add(Person(naam="Iemand"))
    await db_session.flush()
    assert (await db_session.execute(build())).all()
    with as_request(db_session):
        set_viewer(db_session, _nobody())
        assert not (await db_session.execute(build())).all()
        with unrestricted(db_session, "test"):
            assert (await db_session.execute(build())).all()
        assert not (await db_session.execute(build())).all()


async def test_counts_and_details_are_filtered(db_session, hidden_lead):
    lead_id = hidden_lead.id
    db_session.expunge_all()
    with as_request(db_session):
        set_viewer(db_session, _nobody())
        count = select(func.count()).select_from(Lead)
        assert (await db_session.execute(count)).scalar_one() == 0
        assert await db_session.get(Lead, lead_id) is None


async def test_hidden_relation_is_empty(db_session):
    """A visible lead that points at a hidden node does not give it away."""
    elsewhere = await make_org(db_session, "Elders")
    node = CorpusNode(
        title="Verborgen", node_type="dossier", organisatie_eenheid_id=elsewhere.id
    )
    lead = Lead(title="Open lead")
    db_session.add_all([node, lead])
    await db_session.flush()
    db_session.add(LeadNode(lead_id=lead.id, node_id=node.id))
    await db_session.flush()
    db_session.expunge_all()
    with as_request(db_session):
        set_viewer(db_session, _nobody())
        stmt = select(Lead).options(
            selectinload(Lead.linked_nodes).selectinload(LeadNode.node)
        )
        seen = (await db_session.execute(stmt)).scalars().one()
        assert not seen.linked_nodes


async def test_own_change_stays_visible_in_the_same_request(db_session):
    """Creating something answers with it, also when the contexts are older."""
    person = await make_person(db_session, "Maker")
    with as_request(db_session):
        await view_as(db_session, person)
        initiatief = Initiatief(naam="Nieuw", slug="nieuw")
        db_session.add(initiatief)
        await db_session.flush()
        stmt = select(Initiatief.naam).where(Initiatief.id == initiatief.id)
        assert (await db_session.execute(stmt)).scalar_one() == "Nieuw"


async def test_joined_alias_is_filtered_on_its_own_row(db_session):
    """The rule of a joined alias tests the alias, not the table beside it."""
    elsewhere = await make_org(db_session, "Elders")
    db_session.add_all(
        [
            CorpusNode(title="Open", node_type="dossier"),
            CorpusNode(
                title="Dicht", node_type="dossier", organisatie_eenheid_id=elsewhere.id
            ),
        ]
    )
    await db_session.flush()
    other = aliased(CorpusNode)
    stmt = select(other.title).select_from(CorpusNode).join(other, true())
    with as_request(db_session):
        # Twice with another viewer: the cached statement takes new values.
        set_viewer(db_session, _nobody())
        assert (await db_session.scalars(stmt)).all() == ["Open"]
        insider = _nobody()
        insider.org.visible_eenheid_ids = [elsewhere.id]
        set_viewer(db_session, insider)
        assert set((await db_session.scalars(stmt)).all()) == {"Open", "Dicht"}


async def test_task_without_eenheid_follows_its_node(db_session):
    elsewhere = await make_org(db_session, "Elders")
    doer = await make_person(db_session, "Uitvoerder")
    node = CorpusNode(
        title="Dicht", node_type="dossier", organisatie_eenheid_id=elsewhere.id
    )
    db_session.add(node)
    await db_session.flush()
    db_session.add(Task(title="Werk", node_id=node.id, assignee_id=doer.id))
    await db_session.flush()
    outsider, insider, assignee = _nobody(), _nobody(), _nobody()
    insider.org.visible_eenheid_ids = [elsewhere.id]
    assignee.org.person_id = doer.id
    with as_request(db_session):
        for viewer, seen in ((outsider, []), (insider, ["Werk"]), (assignee, ["Werk"])):
            set_viewer(db_session, viewer)
            assert (await db_session.scalars(select(Task.title))).all() == seen


async def test_work_of_an_initiatief_follows_the_initiatief(db_session):
    """Also when another eenheid does it: the eenheid does not hide it."""
    elsewhere = await make_org(db_session, "Elders")
    initiatief = Initiatief(naam="Zichtbaar", slug="zichtbaar")
    db_session.add(initiatief)
    await db_session.flush()
    issue = Issue(title="Vraag", initiatief_id=initiatief.id, status="open")
    db_session.add(issue)
    await db_session.flush()
    task = Task(title="Werk", issue_id=issue.id, organisatie_eenheid_id=elsewhere.id)
    db_session.add(task)
    await db_session.flush()
    with as_request(db_session):
        viewer = _nobody()
        set_viewer(db_session, viewer)
        assert not (await db_session.scalars(select(Task.title))).all()
        viewer = _nobody()
        viewer.initiatief.visible_initiatief_ids = [initiatief.id]
        set_viewer(db_session, viewer)
        assert (await db_session.scalars(select(Task.title))).all() == ["Werk"]


async def test_built_rules_are_shared_by_equal_rights_only(db_session):
    """The rules are kept between requests: never for someone with other rights."""
    secret = Initiatief(naam="Geheim")
    db_session.add(secret)
    await db_session.flush()
    count = select(func.count(Initiatief.id)).where(Initiatief.id == secret.id)

    async def sees(viewer: Viewer) -> int:
        set_viewer(db_session, viewer)
        return await db_session.scalar(count)

    member = uuid.uuid4()

    def viewer(ids: list, person_id=member) -> Viewer:
        found = _nobody()
        found.org.person_id = found.initiatief.person_id = person_id
        found.initiatief.visible_initiatief_ids = ids
        return found

    with unrestricted(db_session, "test"):
        before, again = viewer([secret.id]), viewer([secret.id])
        assert await sees(before) == 1
        assert await sees(again) == 1
        assert again.options is before.options
        # Taken off the initiatief: the next request does not see it.
        assert await sees(viewer([])) == 0
        assert await sees(viewer([], person_id=uuid.uuid4())) == 0

        # What a request made itself is seen by that request alone.
        maker = viewer([])
        assert await sees(maker) == 0
        new = Initiatief(naam="Nieuw")
        db_session.add(new)
        await db_session.flush()
        own = select(func.count(Initiatief.id)).where(Initiatief.id == new.id)
        assert await db_session.scalar(own) == 1
        set_viewer(db_session, viewer([]))
        assert await db_session.scalar(own) == 0


async def test_deleting_a_task_finds_the_hidden_ones_below(db_session):
    """They go along with it, and so must their files."""
    elsewhere = await make_org(db_session, "Elders")
    node = CorpusNode(title="Node", node_type="dossier")
    db_session.add(node)
    await db_session.flush()
    parent = Task(title="Hoofdtaak", node_id=node.id)
    db_session.add(parent)
    await db_session.flush()
    child = Task(
        title="Verborgen",
        node_id=node.id,
        parent_id=parent.id,
        organisatie_eenheid_id=elsewhere.id,
    )
    db_session.add(child)
    await db_session.flush()
    with as_request(db_session):
        set_viewer(db_session, _nobody())
        assert await _onderliggende_ids(db_session, parent.id) == [child.id]


# ---------------------------------------------------------------------------
# The whole application
# ---------------------------------------------------------------------------

# What a path or query parameter points at, where its name does not say it: by
# the path segment before it, or by its own name.
_SEGMENTS = {
    "abonnementen": "parlementair_abonnement",
    "activities": "lead_activity",
    "attachments": "lead_attachment",
    "casussen": "casus",
    "casussoorten": "casus_soort",
    "columns": "lead_column",
    "comments": "task_comment",
    "debatten": "debat_aankondiging",
    "edges": "edge",
    "imports": "parlementair_item",
    "initiatieven": "initiatief",
    "issues": "issue",
    "leads": "lead",
    "nodes": "corpus_node",
    "opdrachten": "opdracht",
    "organisatie": "organisatie_eenheid",
    "people": "person",
    "rollen": "initiatief_rol",
    "tasks": "task",
    "updates": "lead_update",
    "vragen": "issue",
}
_NAMES = {
    "eenheid_id": "organisatie_eenheid",
    "exclude_id": "corpus_node",
    "from_id": "corpus_node",
    "from_node_id": "corpus_node",
    "instrument_id": "corpus_node",
    "node_id": "corpus_node",
    "resource_id": "initiatief",
    "target_id": "corpus_node",
    "to_id": "corpus_node",
    "to_node_id": "corpus_node",
}
# Not about data of the application, or it takes the system down with it.
_NOT_ASKED = ("/api/health", "/api/admin/database", "/api/auth/")


def _hidden_id(name: str, before: str, ids: dict) -> str:
    table = _SEGMENTS.get(before) or _NAMES.get(name) or name.removesuffix("_id")
    return str(ids.get(table) or uuid.uuid4())


def _url(route: APIRoute, ids: dict) -> str:
    parts = route.path.split("/")
    for i, part in enumerate(parts):
        if match := re.fullmatch(r"\{(\w+)(?::\w+)?\}", part):
            fixed = {"resource_type": "initiatief", "slug": "geheim"}
            parts[i] = fixed.get(match[1]) or _hidden_id(match[1], parts[i - 1], ids)
    return "/".join(parts)


def _queries(route: APIRoute, ids: dict) -> list[dict]:
    """The bare call, and one with every id and text parameter by itself."""
    required, optional = {}, []
    for param in route.dependant.query_params:
        annotation = param.field_info.annotation
        kinds = get_args(annotation) or (annotation,)
        if uuid.UUID in kinds:
            value = _hidden_id(param.name, "", ids)
        elif str in kinds:
            value = MARKER
        elif param.field_info.is_required():
            value = "1"
        else:
            continue
        if param.field_info.is_required():
            required[param.alias] = value
        else:
            optional.append({param.alias: value})
    return [required, *({**required, **extra} for extra in optional)]


def _routes(app, *, reading: bool) -> list[tuple[str, APIRoute]]:
    return [
        (method, route)
        for route in app.routes
        if isinstance(route, APIRoute)
        and route.path.startswith("/api/")
        and not route.path.startswith(_NOT_ASKED)
        for method in sorted(route.methods - {"HEAD"})
        if (method == "GET") == reading
    ]


@asynccontextmanager
async def _client(app, conn, person):
    """Every request gets a session of its own, like in production."""

    async def _db():
        async with AsyncSession(
            bind=conn,
            expire_on_commit=False,
            join_transaction_mode="create_savepoint",
        ) as session:
            yield request_session(session)

    app.dependency_overrides[get_db] = _db
    app.dependency_overrides[get_optional_user] = lambda: person
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://test",
        headers={"Authorization": "Bearer test"},
    ) as client:
        yield client


async def _hidden_text_in_answers(app, conn, person, ids, *, reading) -> list[str]:
    """Call the routes as *person* and list the answers with hidden text."""
    found = []
    async with _client(app, conn, person) as client:
        for method, route in _routes(app, reading=reading):
            url = _url(route, ids)
            body = {} if reading else {"json": {}}
            for query in _queries(route, ids) if reading else [{}]:
                undo = await conn.begin_nested()
                resp = await client.request(method, url, params=query, **body)
                await undo.rollback()
                if resp.status_code == 422:
                    continue  # Repeats the question, not the data.
                line = f"{resp.status_code} {method} {route.path} {query or ''}"
                if resp.status_code == 500:
                    found.append(f"{line}: fout, dus niets gecontroleerd")
                elif texts := set(re.findall(rf"{MARKER} [\w ]+", resp.text)):
                    found.append(f"{line}: {', '.join(sorted(texts))}")
    return found


@pytest.fixture
async def outsider(db_session):
    """Every role that belongs to an eenheid, in an eenheid of their own."""
    own = await make_org(db_session, "Eigen eenheid")
    # Otherwise every route about opdrachten answers 403 and proves nothing.
    await turn_on_opdrachten(db_session, own)
    person = await make_person(db_session, "Buitenstaander")
    await place(db_session, person, own)
    for role in ("editor", "unit_manager", "ministry_admin"):
        await grant_role(db_session, person, role, own)
    return person


@pytest.fixture
async def secrets(db_session, outsider):
    """The hidden rows, and visible ones that point at them."""
    conn = await db_session.connection()
    ids = await build_secret_world(conn, set(OPEN_MODELS))
    # Hidden by the initiatief alone: without an eenheid that hides them too.
    for lead in (
        Lead(title=f"{MARKER} losse lead", initiatief_id=ids["initiatief"]),
        Issue(title=f"{MARKER} losse vraag", initiatief_id=ids["initiatief"]),
    ):
        db_session.add(lead)
    db_session.add(
        Task(
            title=f"{MARKER} casustaak",
            casus_id=ids["casus"],
            assignee_id=outsider.id,
        )
    )
    node = CorpusNode(title="Open node", node_type="dossier", status="actief")
    lead = Lead(title="Open lead")
    opdracht = Opdracht(
        titel="Open opdracht",
        type="opdracht",
        begrotingsjaar=2026,
        instrument_id=ids["corpus_node"],
    )
    db_session.add_all([node, lead, opdracht])
    await db_session.flush()
    db_session.add_all(
        [
            Edge(
                from_node_id=node.id,
                to_node_id=ids["corpus_node"],
                edge_type_id=ids["edge_type"],
                description=f"{MARKER} edge",
            ),
            Task(title="Open taak", node_id=ids["corpus_node"]),
            Task(
                title="Eigen taak", node_id=ids["corpus_node"], assignee_id=outsider.id
            ),
            Task(
                title="Taak op opdracht", node_id=node.id, opdracht_id=ids["opdracht"]
            ),
            LeadNode(lead_id=lead.id, node_id=ids["corpus_node"]),
            OpdrachtNode(opdracht_id=opdracht.id, node_id=ids["corpus_node"]),
        ]
    )
    await db_session.commit()
    pointing = {"corpus_node": node.id, "lead": lead.id, "opdracht": opdracht.id}
    return conn, ids, {**ids, **pointing}


@pytest.fixture
def fresh_app(monkeypatch):
    """The application, without a way out to the Kamer, Mattermost or an LLM."""
    from bouwmeester.core.app import create_app

    async def _no_network(_transport, request):
        raise httpx.ConnectError("geen netwerk in deze test", request=request)

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", _no_network)
    return create_app()


async def test_no_route_shows_an_outsider_hidden_text(fresh_app, outsider, secrets):
    conn, hidden, _ = secrets
    found = await _hidden_text_in_answers(
        fresh_app, conn, outsider, hidden, reading=True
    )
    assert not found, "\n".join(found)


async def test_visible_rows_do_not_give_hidden_ones_away(fresh_app, outsider, secrets):
    conn, _, pointing = secrets
    found = await _hidden_text_in_answers(
        fresh_app, conn, outsider, pointing, reading=True
    )
    assert not found, "\n".join(found)


async def test_no_change_shows_an_outsider_hidden_text(fresh_app, outsider, secrets):
    conn, hidden, _ = secrets
    found = await _hidden_text_in_answers(
        fresh_app, conn, outsider, hidden, reading=False
    )
    assert not found, "\n".join(found)


async def test_the_questions_do_find_something(fresh_app, db_session, secrets, caplog):
    """The same questions show a super admin the hidden rows.

    Without this the tests above would also pass when they ask the wrong thing.
    """
    conn, hidden, _ = secrets
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    await db_session.commit()
    found = await _hidden_text_in_answers(fresh_app, conn, admin, hidden, reading=True)
    broken = [line for line in found if "fout, dus niets" in line]
    assert not broken, "\n".join(broken)
    # A list leaves out rows it cannot show (validate_list), hiding a leak.
    skipped = {r.getMessage() for r in caplog.records if "Skipping" in r.msg}
    assert not skipped, "\n".join(skipped)
    shown = "\n".join(found)
    for model in (CorpusNode, Edge, Initiatief, Lead, Casus, Issue, Task, Opdracht):
        assert f"{MARKER} {model.__tablename__} " in shown, model.__tablename__


def test_no_route_opens_a_session_of_its_own():
    """``async_session()`` has no viewer and sees everything: use ``get_db``."""
    package = Path(routes.__file__).parents[2]
    files = [*package.glob("api/**/*.py"), *package.glob("services/chat*.py")]
    assert len(files) > 40
    for file in files:
        assert "async_session" not in file.read_text(), file.name


# ---------------------------------------------------------------------------
# Outside the routes: the chat and Mattermost
# ---------------------------------------------------------------------------

CHANNEL = "channel-of-the-hidden-one"


async def _hidden_text_in_chat(conn, person, ids) -> list[str]:
    """Let the chat use every reading tool as *person*, with hidden ids."""
    found = []
    for name, tool in _READ_TOOLS.items():
        properties = tool["function"]["parameters"].get("properties", {})
        known = {"organisatie_id": "organisatie_eenheid", **_NAMES}
        args = {
            arg: str(ids.get(known.get(arg) or arg.removesuffix("_id")) or MARKER)
            for arg, spec in properties.items()
            if spec.get("type") == "string"
            and (arg.endswith("_id") or arg in ("query", "title"))
        }
        async with AsyncSession(
            bind=conn, join_transaction_mode="create_savepoint"
        ) as session:
            request_session(session)
            await view_as(session, person)
            answer = await _execute_read_tool(name, args, session, person_id=person.id)
        # What a tool says when it breaks, and a broken tool proves nothing.
        assert "Er is een fout opgetreden" not in answer, name
        if texts := set(re.findall(rf"{MARKER} [\w ]+", answer)):
            found.append(f"{name} {args}: {', '.join(sorted(texts))}")
    return found


async def test_no_chat_tool_shows_an_outsider_hidden_text(
    fresh_app, db_session, outsider, secrets
):
    conn, hidden, pointing = secrets
    for ids in (hidden, pointing):
        found = await _hidden_text_in_chat(conn, outsider, ids)
        assert not found, "\n".join(found)

    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    await db_session.commit()
    shown = "\n".join(await _hidden_text_in_chat(conn, admin, hidden))
    for tool in ("search_nodes", "get_node", "get_lead", "get_opdracht"):
        assert f"{tool} " in shown


async def _hidden_text_in_command(conn, person, command: str) -> list[str]:
    async with AsyncSession(
        bind=conn, join_transaction_mode="create_savepoint"
    ) as session:
        session.add(
            MattermostUser(
                person_id=person.id,
                mattermost_user_id=str(person.id)[:26],
                mattermost_username=person.naam.lower(),
            )
        )
        await session.flush()
        request_session(session)
        answer = await MattermostSlashService(session).handle_command(
            str(person.id)[:26], command, channel_id=CHANNEL, channel_name="kanaal"
        )
        await session.rollback()
    return re.findall(rf"{MARKER} [\w ]+", answer["text"])


async def test_no_mattermost_command_shows_an_outsider_hidden_text(
    db_session, outsider, secrets
):
    """The account behind the command counts, like the person behind a request."""
    conn, _, _ = secrets
    admin = await make_person(db_session, "Beheerder")
    await grant_role(db_session, admin, "super_admin")
    await db_session.execute(update(MattermostChannelLink).values(channel_id=CHANNEL))
    # Both could use the app now, or every command would answer the same.
    db_session.add_all(
        WhitelistEmail(email=p.oidc_email.lower()) for p in (admin, outsider)
    )
    await db_session.commit()

    commands = [f"{c} {MARKER}" for c in ("zoek", "status", "koppel lead")]
    commands += ["taken", "kanaal", "volgt"]
    for command in commands:
        assert not await _hidden_text_in_command(conn, outsider, command), command
    for command in (commands[0], commands[1], "kanaal"):
        assert await _hidden_text_in_command(conn, admin, command), command
