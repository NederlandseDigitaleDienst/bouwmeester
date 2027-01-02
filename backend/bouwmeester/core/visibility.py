"""One place that decides which rows a person gets to see.

Every query a request runs goes through this module.  ``bind_viewer`` ties the
person behind the request to the database session, and ``_only_visible_rows``
then adds the rule of every table to every ORM ``select``: lists, details,
counts, exports, joins and loaded relations alike.  A route or repository does
not have to ask for it, so it cannot forget it.  A hidden row behaves like a
row that does not exist: absent from a list, ``None`` as a relation, 404 as a
detail.

- ``_RULES`` holds the rule per model, ``OPEN_MODELS`` the models that every
  logged-in person may read, with the reason.  A model must be in one of the
  two (``tests/test_visibility.py``).
- A request session without a viewer raises on the first query on a table with
  a rule: forgetting to bind closes the door instead of opening it.
- Work that has to look past the rules (is this slug taken?) says so with
  ``unrestricted(session, "reason")``.
- Raw SQL cannot be filtered here, so in a restricted session ``text()`` on a
  table with a rule raises.  Write the query with the models.
- The worker and scripts open their own sessions.  They work for the system,
  not for a person, and see everything.

These rules decide what someone *sees*.  Whether they may change it is decided
by ``core.permissions`` and ``core.authority``, on top of this.
"""

from __future__ import annotations

import logging
import re
from collections import OrderedDict
from collections.abc import AsyncIterator, Callable, Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field, fields
from typing import Any
from uuid import UUID

from fastapi import Depends
from sqlalchemy import (
    ColumnElement,
    Text,
    and_,
    case,
    cast,
    event,
    false,
    or_,
    select,
    true,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import ORMExecuteState, Session
from sqlalchemy.orm.util import LoaderCriteriaOption
from sqlalchemy.sql.elements import TextClause

from bouwmeester import models as m
from bouwmeester.core.database import VIEWER_KEY, Base, get_db
from bouwmeester.core.initiatief_context import (
    InitiatiefContext,
    build_initiatief_context,
    get_initiatief_context,
)
from bouwmeester.core.org_context import (
    OrgContext,
    build_org_context,
    get_org_context,
)
from bouwmeester.core.permissions import PermissionContext, get_permission_context
from bouwmeester.models.onderzoeksverslag import Onderzoeksverslag
from bouwmeester.models.parlementair_abonnement import ParlementairAbonnement
from bouwmeester.models.parlementair_treffer import ParlementairTreffer
from bouwmeester.models.person import Person
from bouwmeester.models.signaalcontext import Signaalcontext

logger = logging.getLogger(__name__)

Rule = Callable[[Any, "Viewer"], ColumnElement[bool]]


class NoViewerError(RuntimeError):
    """A request queried a table with a rule before anyone was bound to it."""


class RawSqlError(RuntimeError):
    """Raw SQL on a table with a rule, in a session that must be filtered."""


@dataclass
class Viewer:
    """Whose eyes a session looks through."""

    org: OrgContext
    initiatief: InitiatiefContext
    # Holds audit:read for the whole organisation, not for one eenheid.
    audits_everything: bool = False
    # What this request made or changed itself stays readable until its end:
    # the answer to "create" and "move to another eenheid" is the row itself.
    touched: dict[type, set[UUID]] = field(default_factory=dict)
    # Made once per request: the rules as options for a statement, and the
    # subqueries they share.  Sharing is what keeps this fast: SQLAlchemy looks
    # at an element it has seen before in the same statement only once.
    options: list | None = None
    subqueries: dict[type, Any] = field(default_factory=dict)

    @property
    def sees_everything(self) -> bool:
        return self.org.is_admin and self.initiatief.is_admin


# ---------------------------------------------------------------------------
# The rules
# ---------------------------------------------------------------------------


def _visible(model: type, viewer: Viewer):
    """Subquery with the ids of the rows of *model* this viewer sees.

    On an alias of the plain table: the alias keeps it from correlating with
    the query around it, the plain table keeps the rules from being applied to
    the rule itself.
    """
    if model not in viewer.subqueries:
        table = model.__table__.alias()
        viewer.subqueries[model] = select(table.c.id).where(
            _RULES[model](table.c, viewer)
        )
    return viewer.subqueries[model]


def _in_eenheid(column, viewer: Viewer) -> ColumnElement[bool]:
    """Without an eenheid for everyone, otherwise in an eenheid in view."""
    if not viewer.org.is_authenticated:
        return column.is_(None)
    eenheden = {*viewer.org.visible_eenheid_ids, *viewer.org.shared_eenheid_ids}
    return or_(column.is_(None), column.in_(eenheden))


def _in_initiatief(column, viewer: Viewer) -> ColumnElement[bool]:
    """Without an initiatief for everyone, otherwise in an initiatief in view."""
    return or_(column.is_(None), column.in_(_visible(m.Initiatief, viewer)))


def _touched(model: type, c, viewer: Viewer) -> ColumnElement[bool]:
    ids = viewer.touched.get(model)
    return c.id.in_(ids) if ids else false()


def _initiatief(c, viewer: Viewer) -> ColumnElement[bool]:
    # A copy: a built rule outlives the request (_criteria).
    ids = list(viewer.initiatief.visible_initiatief_ids)
    return or_(c.id.in_(ids), _touched(m.Initiatief, c, viewer))


def _corpus_node(c, viewer: Viewer) -> ColumnElement[bool]:
    return or_(
        _in_eenheid(c.organisatie_eenheid_id, viewer),
        _touched(m.CorpusNode, c, viewer),
    )


def _lead(c, viewer: Viewer) -> ColumnElement[bool]:
    return or_(_in_initiatief(c.initiatief_id, viewer), _touched(m.Lead, c, viewer))


def _issue(c, viewer: Viewer) -> ColumnElement[bool]:
    """Follows the casus; a vraag without one follows its own initiatief."""
    return or_(
        c.casus_id.in_(_visible(m.Casus, viewer)),
        and_(
            c.casus_id.is_(None),
            c.initiatief_id.in_(_visible(m.Initiatief, viewer)),
        ),
    )


def _task(c, viewer: Viewer) -> ColumnElement[bool]:
    """Work of an initiatief follows the initiatief, for the assignee as well.

    Its eenheid says who does the work, not who may see it.  Outside an
    initiatief the eenheid counts, or the node of a task without eenheid,
    except for whoever has to do the task.
    """
    in_eenheid = and_(
        _in_eenheid(c.organisatie_eenheid_id, viewer),
        # Without an eenheid of its own a task follows the node it hangs on.
        or_(
            c.organisatie_eenheid_id.is_not(None),
            c.node_id.is_(None),
            c.node_id.in_(_visible(m.CorpusNode, viewer)),
        ),
    )
    if viewer.org.person_id is not None:
        in_eenheid = or_(in_eenheid, c.assignee_id == viewer.org.person_id)
    return or_(
        c.casus_id.in_(_visible(m.Casus, viewer)),
        and_(c.casus_id.is_(None), c.issue_id.in_(_visible(m.Issue, viewer))),
        and_(c.casus_id.is_(None), c.issue_id.is_(None), in_eenheid),
        _touched(m.Task, c, viewer),
    )


def _opdracht(c, viewer: Viewer) -> ColumnElement[bool]:
    return or_(_in_eenheid(c.opdrachtgever_id, viewer), _touched(m.Opdracht, c, viewer))


def _follows(column: str, model: type, *, optional: bool = False) -> Rule:
    """Seen by whoever sees the row of *model* that *column* points at."""

    def rule(c, viewer: Viewer) -> ColumnElement[bool]:
        own = getattr(c, column)
        seen = own.in_(_visible(model, viewer))
        return or_(own.is_(None), seen) if optional else seen

    return rule


def _follows_both(first: str, a: type, second: str, b: type) -> Rule:
    """A link between two things is seen by whoever sees both ends."""

    def rule(c, viewer: Viewer) -> ColumnElement[bool]:
        return and_(
            getattr(c, first).in_(_visible(a, viewer)),
            getattr(c, second).in_(_visible(b, viewer)),
        )

    return rule


def _follows_scope(**scopes: type) -> Rule:
    """The same for a polymorphic ``scope_type`` and ``scope_id``."""

    def rule(c, viewer: Viewer) -> ColumnElement[bool]:
        return or_(
            *(
                and_(c.scope_type == name, c.scope_id.in_(_visible(model, viewer)))
                for name, model in scopes.items()
            )
        )

    return rule


def _notification(c, viewer: Viewer) -> ColumnElement[bool]:
    """Its text names what it links to, so it goes when that is hidden.

    The task counts first, then the lead, then the node: someone keeps the
    message about their own task on a node they may not see.
    """
    return case(
        (
            c.related_task_id.is_not(None),
            c.related_task_id.in_(_visible(m.Task, viewer)),
        ),
        (
            c.related_lead_id.is_not(None),
            c.related_lead_id.in_(_visible(m.Lead, viewer)),
        ),
        (
            c.related_node_id.is_not(None),
            c.related_node_id.in_(_visible(m.CorpusNode, viewer)),
        ),
        else_=true(),
    )


# Ids in the free-form details of an audit line, and what they point at.
_ACTIVITY_DETAILS: dict[str, type] = {
    "casus_id": m.Casus,
    "initiatief_id": m.Initiatief,
    "issue_id": m.Issue,
    "lead_id": m.Lead,
    "node_id": m.CorpusNode,
    "opdracht_id": m.Opdracht,
    "task_id": m.Task,
}


def _activity(c, viewer: Viewer) -> ColumnElement[bool]:
    """An audit line is as confidential as everything it is about.

    Whoever did it keeps seeing it.  For others a line about something that is
    gone is hidden: nothing tells any more whose it was.
    """
    if viewer.audits_everything:
        return c.id.is_not(None)
    about = [
        or_(c.node_id.is_(None), c.node_id.in_(_visible(m.CorpusNode, viewer))),
        or_(c.task_id.is_(None), c.task_id.in_(_visible(m.Task, viewer))),
        or_(c.edge_id.is_(None), c.edge_id.in_(_visible(m.Edge, viewer))),
    ]
    for key, model in _ACTIVITY_DETAILS.items():
        seen = _visible(model, viewer).subquery()
        mentioned = c.details[key].as_string()
        about.append(
            or_(mentioned.is_(None), mentioned.in_(select(cast(seen.c.id, Text))))
        )
    rule = and_(*about)
    if viewer.org.person_id is not None:
        rule = or_(rule, c.actor_id == viewer.org.person_id)
    return rule


_node = _follows("id", m.CorpusNode)
_of_node = _follows("node_id", m.CorpusNode)
_of_initiatief = _follows("initiatief_id", m.Initiatief)
_of_lead = _follows("lead_id", m.Lead)
_of_casus = _follows("casus_id", m.Casus)
_of_issue = _follows("issue_id", m.Issue)
_of_task = _follows("task_id", m.Task)

_RULES: dict[type, Rule] = {
    m.Activity: _activity,
    m.CorpusNode: _corpus_node,
    m.CorpusNodeStatus: _of_node,
    m.CorpusNodeTitle: _of_node,
    m.NodeTag: _of_node,
    m.Beleidskader: _node,
    m.Beleidsoptie: _node,
    m.Bron: _node,
    m.Doel: _node,
    m.Dossier: _node,
    m.Effect: _node,
    m.Instrument: _node,
    m.Maatregel: _node,
    m.PolitiekeInput: _node,
    m.Probleem: _node,
    m.BronBijlage: _follows("bron_id", m.CorpusNode),
    m.Edge: _follows_both("from_node_id", m.CorpusNode, "to_node_id", m.CorpusNode),
    m.SuggestedEdge: _follows("target_node_id", m.CorpusNode),
    m.StukOnderwerp: _follows("node_id", m.CorpusNode, optional=True),
    m.Initiatief: _initiatief,
    m.InitiatiefCirkel: _of_initiatief,
    m.InitiatiefNode: _follows_both(
        "initiatief_id", m.Initiatief, "node_id", m.CorpusNode
    ),
    m.InitiatiefStukWeg: _of_initiatief,
    m.InitiatiefPersoonFocus: _of_initiatief,
    m.InitiatiefRol: _of_initiatief,
    m.InitiatiefRolInteresse: _follows("rol_id", m.InitiatiefRol),
    m.InitiatiefRolRaakvlak: _follows_both(
        "rol_a_id", m.InitiatiefRol, "rol_b_id", m.InitiatiefRol
    ),
    m.InitiatiefUpdatePost: _of_initiatief,
    m.InitiatiefUpdateCasus: _of_casus,
    m.InitiatiefUpdateVraag: _of_issue,
    m.CasusSoort: _of_initiatief,
    m.DebatAankondiging: _of_initiatief,
    m.LeadColumn: _of_initiatief,
    m.SuggestedLead: _of_initiatief,
    m.MattermostAntwoord: _of_initiatief,
    m.Lead: _lead,
    m.StandupVoorstel: lambda c, viewer: c.person_id == viewer.org.person_id,
    m.LeadActivity: _of_lead,
    m.LeadAttachment: _of_lead,
    m.LeadNode: _follows_both("lead_id", m.Lead, "node_id", m.CorpusNode),
    m.LeadTag: _of_lead,
    m.LeadUpdatePost: _of_lead,
    m.Casus: _of_initiatief,
    m.CasusCasusSoort: _of_casus,
    m.CasusKanaalbericht: _of_casus,
    m.Issue: _issue,
    Onderzoeksverslag: _of_issue,
    m.Notification: _notification,
    m.Task: _task,
    m.TaskAttachment: _of_task,
    m.TaskComment: _of_task,
    m.Opdracht: _opdracht,
    m.OpdrachtNode: _follows_both("opdracht_id", m.Opdracht, "node_id", m.CorpusNode),
    m.FccSyncLog: _follows("opdracht_id", m.Opdracht, optional=True),
    m.GitHubLink: _follows_scope(lead=m.Lead, initiatief=m.Initiatief),
    m.MattermostChannelLink: _follows_scope(
        lead=m.Lead, initiatief=m.Initiatief, casus=m.Casus
    ),
    m.MattermostPostLink: _follows_scope(
        lead=m.Lead, initiatief=m.Initiatief, casus=m.Casus
    ),
    ParlementairAbonnement: _follows_scope(lead=m.Lead, initiatief=m.Initiatief),
    ParlementairTreffer: _follows("abonnement_id", ParlementairAbonnement),
    Signaalcontext: _follows_scope(lead=m.Lead, initiatief=m.Initiatief),
    m.StakeholderAssessment: _follows_scope(
        corpus_node=m.CorpusNode, initiatief=m.Initiatief
    ),
}

RESTRICTED_MODELS = frozenset(_RULES)

_ORG = "organisatie en personen zijn organisatiebreed zichtbaar"
_RIGHTS = "nodig om rechten te bepalen; namen van bronnen volgen hun eigen regel"
_OWN = "de route geeft alleen het eigen exemplaar"
_ADMIN = "alleen via beheerroutes met een eigen recht"
_REFERENCE = "naslag, voor iedereen gelijk"
_KAMER = "openbare informatie van de Tweede Kamer"

# Models without a rule: every logged-in person may read them, or the route
# itself decides.  By table name, because some of them are not exported.
OPEN_MODELS: dict[str, str] = {
    "absence": _ORG,
    "mattermost_lidmaatschap": _ORG,
    "organisatie_eenheid": _ORG,
    "organisatie_eenheid_naam": _ORG,
    "organisatie_eenheid_parent": _ORG,
    "organisatie_email_domein": _ORG,
    "person": _ORG,
    "person_email": _ORG,
    "person_organisatie_eenheid": _ORG,
    "person_phone": _ORG,
    "persoon_samenwerkingsverband": _ORG,
    "samenwerkingsverband": _ORG,
    "kring": "de kringregels staan in services/kring_service.py",
    "kring_eenheid": "de kringregels staan in services/kring_service.py",
    "kring_samenwerkingsverband": "zie services/kring_service.py",
    "person_foto": "toestemming en kring bepalen dit, services/foto_service.py",
    "org_plaat": "eigen recht orgplaat:read",
    "org_plaat_versie": "eigen recht orgplaat:read",
    "org_plaat_toegang": _RIGHTS,
    "eenheid_module": _RIGHTS,
    "permission": _RIGHTS,
    "person_role": _RIGHTS,
    "resource_permission": _RIGHTS,
    "role": _RIGHTS,
    "role_permission": _RIGHTS,
    "shared_access": _RIGHTS,
    "chat_attachment": _OWN,
    "chat_conversation": _OWN,
    "http_sessions": _OWN,
    "mattermost_link_code": _OWN,
    "mattermost_user": _OWN,
    "onboarding_dismissal": _OWN,
    "org_placement_request": "eigen aanvragen, of het recht om te beslissen",
    "personal_api_key": _OWN,
    "webauthn_credential": _OWN,
    "weekbericht": "geen route geeft dit terug; het gaat naar de ontvanger zelf",
    "access_request": _ADMIN,
    "app_config": _ADMIN,
    "organisatie_voorstel": (
        "systeembeheerder alles, de agent zijn eigen voorstellen, een "
        "leidinggevende wat is doorgegeven"
    ),
    "pending_reconciliation": _ADMIN,
    "sync_run": _ADMIN,
    "tooi_sync_log": _ADMIN,
    "whitelist_email": _ADMIN,
    "worker_heartbeat": _ADMIN,
    "import_watermerk": _ADMIN,
    "edge_schema_rule": _REFERENCE,
    "edge_type": _REFERENCE,
    "nieuwsbron": _REFERENCE,
    "tag": _REFERENCE,
    "mention": "alleen ids; de titel van de bron volgt haar eigen regel",
    "parlementair_item": _KAMER,
    "parlementair_alert_post": _KAMER,
    "debat_markering": _KAMER,
    "debat_markering_vermelding": _KAMER,
    "debat_ondertitel": _KAMER,
    "debat_sessie": _KAMER,
    "debat_spreekbeurt": _KAMER,
}


# ---------------------------------------------------------------------------
# Applying them
# ---------------------------------------------------------------------------


class _Rule(LoaderCriteriaOption):
    """``with_loader_criteria`` that also holds for an explicitly joined alias.

    SQLAlchemy adapts the rule to an alias in the WHERE clause, but not in the
    ON clause of ``join(alias, ...)``.  There it would test the wrong row.
    """

    __slots__ = ()
    # The same cache key: the alias itself is already part of the statement.
    _traverse_internals = LoaderCriteriaOption._traverse_internals

    def _resolve_where_criteria(self, ext_info):
        rule = super()._resolve_where_criteria(ext_info)
        if ext_info.is_aliased_class:
            rule = ext_info._adapter.traverse(rule)
        return rule


# The rules of the last few viewers.  Building them takes longer than most
# queries, and they are the same for every request of someone whose rights did
# not change.  The key holds all a rule may look at (the viewer, and nothing that
# changes by itself, like the date), read from the database by the request: other
# rights are another key.
_RULES_KEPT = 64
_built_rules: OrderedDict[tuple, tuple[list, dict[type, Any]]] = OrderedDict()


def _rules_key(viewer: Viewer) -> tuple:
    def values(context) -> tuple:
        return tuple(
            frozenset(value) if isinstance(value, list | set) else value
            for value in (getattr(context, f.name) for f in fields(context))
        )

    return (values(viewer.org), values(viewer.initiatief), viewer.audits_everything)


def _criteria(viewer: Viewer) -> list:
    if viewer.options is None and not viewer.touched:
        key = _rules_key(viewer)
        if key in _built_rules:
            _built_rules.move_to_end(key)
        else:
            _built_rules[key] = (_build_options(viewer), viewer.subqueries)
            if len(_built_rules) > _RULES_KEPT:
                _built_rules.popitem(last=False)
        viewer.options, viewer.subqueries = _built_rules[key]
    elif viewer.options is None:
        viewer.options = _build_options(viewer)
    return viewer.options


def _build_options(viewer: Viewer) -> list:
    return [
        _Rule(
            model,
            rule(model, viewer),
            include_aliases=True,
        )
        for model, rule in _RULES.items()
    ]


_RESTRICTED_TABLES = re.compile(
    r"\b(?:from|join|update|into)\s+\"?("
    + "|".join(sorted(model.__tablename__ for model in _RULES))
    + r")\b",
    re.IGNORECASE,
)


def _restricted_tables(state: ORMExecuteState) -> set[str]:
    """Names of the tables with a rule that a statement reads."""
    from sqlalchemy.sql import visitors

    names = {model.__tablename__ for model in _RULES}
    return {
        element.name
        for element in visitors.iterate(state.statement)
        if element.__visit_name__ == "table" and element.name in names
    }


@event.listens_for(Session, "do_orm_execute")
def _only_visible_rows(state: ORMExecuteState) -> None:
    info = state.session.info
    if VIEWER_KEY not in info:
        return  # The worker or a script: not on behalf of a person.
    viewer: Viewer | None = info[VIEWER_KEY]
    if viewer is not None and viewer.sees_everything:
        return

    if isinstance(state.statement, TextClause):
        if match := _RESTRICTED_TABLES.search(state.statement.text):
            raise RawSqlError(
                f"Raw SQL on {match[1]} cannot be limited to what someone may "
                "see. Write it with the models, or use unrestricted()."
            )
        return
    if not state.is_select:
        return
    if state.is_column_load:
        return  # A refresh of a row this session already holds.
    if not state.is_orm_statement and (tables := _restricted_tables(state)):
        raise RawSqlError(
            f"Query on the table {', '.join(sorted(tables))} instead of the "
            "model: the rules only reach models. Select from the model, or use "
            "unrestricted()."
        )
    if viewer is None:
        if tables := _restricted_tables(state):
            raise NoViewerError(
                f"Query on {', '.join(sorted(tables))} in a request without a "
                "viewer. Include the router with bind_viewer, or say why it "
                "may look with unrestricted()."
            )
        return
    criteria = _criteria(viewer)
    # Loading a relation inherits the options of the query that found its
    # parent, unless that one ran before the viewer was known.
    if any(option is criteria[0] for option in state.statement._with_options):
        return
    state.statement = state.statement.options(*criteria)


_TRACKED = (
    m.CorpusNode,
    m.Initiatief,
    m.Lead,
    m.Opdracht,
    m.Task,
)


@event.listens_for(Session, "after_flush")
def _remember_own_changes(session: Session, _context) -> None:
    viewer = session.info.get(VIEWER_KEY)
    if viewer is None or viewer.sees_everything:
        return
    for row in (*session.new, *session.dirty):
        for model in _TRACKED:
            if isinstance(row, model) and row.id is not None:
                ids = viewer.touched.setdefault(model, set())
                if row.id not in ids:
                    ids.add(row.id)
                    viewer.options = None
                    # A new dict: other requests may share the old one.
                    viewer.subqueries = {}


def set_viewer(session: AsyncSession, viewer: Viewer) -> None:
    session.info[VIEWER_KEY] = viewer


async def bind_viewer(
    db: AsyncSession = Depends(get_db),
    org_ctx: OrgContext = Depends(get_org_context),
    init_ctx: InitiatiefContext = Depends(get_initiatief_context),
    perm_ctx: PermissionContext = Depends(get_permission_context),
) -> None:
    """Router dependency: this request sees what its person may see."""
    set_viewer(
        db,
        Viewer(
            org=org_ctx,
            initiatief=init_ctx,
            audits_everything=perm_ctx.has_system_permission("audit:read"),
        ),
    )


async def view_as(db: AsyncSession, person: Person | None) -> None:
    """Bind *person* where the request itself has no logged-in user.

    For a Mattermost command: the account behind it is found along the way.
    """
    set_viewer(
        db,
        Viewer(
            org=await build_org_context(db, person),
            initiatief=await build_initiatief_context(db, person),
        ),
    )


async def seen_by(
    db: AsyncSession, person_id: UUID, things: Iterable[tuple[type, UUID]]
) -> set[tuple[type, UUID]]:
    """Which of these ``(model, id)`` pairs *person_id* may see.

    For what is sent to someone else than the person behind the session: the
    one who acts often sees more than the one who gets the message.
    """
    with unrestricted(db, "of een ander dit mag zien"):
        person = await db.get(Person, person_id)
        if person is None:
            return set()
        viewer = Viewer(
            org=await build_org_context(db, person),
            initiatief=await build_initiatief_context(db, person),
        )
        if viewer.sees_everything:
            return set(things)
        seen = set()
        for model, id_ in things:
            stmt = select(model.id).where(
                model.id == id_, model.id.in_(_visible(model, viewer))
            )
            if await db.scalar(stmt) is not None:
                seen.add((model, id_))
        return seen


@contextmanager
def unrestricted(session: AsyncSession, reason: str) -> Iterator[None]:
    """Look past the rules, for *reason*.

    For a check on the whole table (is this name taken?) or work for the
    system.  Nothing read in here may reach the person without a check.
    """
    if not reason:
        raise ValueError("unrestricted() needs a reason")
    missing = object()
    before = session.info.pop(VIEWER_KEY, missing)
    try:
        yield
    finally:
        if before is not missing:
            session.info[VIEWER_KEY] = before


def unrestricted_db(reason: str):
    """``Depends(get_db)`` for a whole route that works past the rules."""

    async def _db(db: AsyncSession = Depends(get_db)) -> AsyncIterator[AsyncSession]:
        with unrestricted(db, reason):
            yield db

    return _db


def models_without_a_decision() -> set[str]:
    """Tables with neither a rule nor a reason to be open."""
    ruled = {model.__tablename__ for model in _RULES}
    return (
        {mapper.local_table.name for mapper in Base.registry.mappers}
        - ruled
        - set(OPEN_MODELS)
    )
