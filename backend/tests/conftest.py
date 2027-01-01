"""Shared fixtures for API tests.

Uses the running PostgreSQL database with per-test transaction rollback
so tests never commit real data.  Under pytest-xdist every worker migrates
a database of its own next to the configured one and drops it afterwards
(see ``_worker_database.py`` for why).
"""

import os
import uuid
import zlib
from datetime import date, timedelta
from typing import Any

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

# The test environment has no OIDC configured. Settings now fails closed
# in that state, so opt in to the no-auth dev mode before the first
# get_settings() call below (it is @lru_cache, so this must run first).
os.environ.setdefault("DEV_NO_AUTH", "1")

from tests._worker_database import (  # noqa: E402
    drop_worker_database,
    use_worker_database,
)

# Has to happen before the first get_settings() too: it points DATABASE_URL
# at the database of this xdist worker.
_WORKER_DATABASE = use_worker_database()


def pytest_sessionfinish(session):
    if _WORKER_DATABASE is not None:
        drop_worker_database(_WORKER_DATABASE)


def pytest_addoption(parser):
    parser.addoption(
        "--shard",
        default=None,
        metavar="I/N",
        help=(
            "Run only shard I of N (1-based), for CI jobs that run next to "
            "each other. Without it every test runs."
        ),
    )


def _shard(config) -> tuple[int, int] | None:
    value = config.getoption("--shard")
    if value is None:
        return None
    try:
        index, total = (int(part) for part in value.split("/"))
    except ValueError:
        raise pytest.UsageError(f"--shard takes I/N, like 1/3, not {value!r}") from None
    if not 1 <= index <= total:
        raise pytest.UsageError(f"--shard {value}: I must be between 1 and N")
    return index, total


def shard_of(nodeid: str, total: int) -> int:
    """The shard (1-based) a test belongs to.

    By a checksum of the test's own id, not by file and not by position: the
    slow tests sit together in a handful of files, and a test must not move
    to another shard because someone added a test above it.  crc32 and not
    ``hash()``, which differs from one process to the next.
    """
    return zlib.crc32(nodeid.encode()) % total + 1


def pytest_collection_modifyitems(config, items):
    shard = _shard(config)
    if shard is None:
        return
    index, total = shard
    keep, leave = [], []
    for item in items:
        (keep if shard_of(item.nodeid, total) == index else leave).append(item)
    if leave:
        config.hook.pytest_deselected(items=leave)
        items[:] = keep


from bouwmeester.core.config import get_settings  # noqa: E402
from bouwmeester.core.database import get_db  # noqa: E402
from bouwmeester.core.session_store import SessionStore  # noqa: E402
from bouwmeester.middleware.session import ServerSideSessionMiddleware  # noqa: E402
from tests.factories import as_request  # noqa: E402

settings = get_settings()


@pytest.fixture(scope="session", autouse=True)
def _one_tls_context_for_all_http_clients():
    """Read the CA bundle once, not for every ``httpx.AsyncClient``.

    The services that follow a debate open a client per tick, and every
    client loads the whole CA bundle into a TLS context of its own: some
    milliseconds each.  A test that replays a debate ticks hundreds of times
    and never makes a connection, so in the replay tests a quarter of the
    time went to reading certificates nobody used.

    Only the default context (``verify=True``, no client certificate) is
    shared, which is what httpx itself recommends doing.  The name patched
    is not public API: when a new httpx no longer has it, nothing is patched
    and the tests are only slower.
    """
    import httpx._transports.default as transport

    original = getattr(transport, "create_ssl_context", None)
    if original is None:
        yield
        return

    shared: dict[tuple, Any] = {}

    def create_ssl_context(verify=True, cert=None, trust_env=True):
        if verify is not True or cert is not None:
            return original(verify=verify, cert=cert, trust_env=trust_env)
        key = (
            trust_env,
            os.environ.get("SSL_CERT_FILE"),
            os.environ.get("SSL_CERT_DIR"),
        )
        if key not in shared:
            shared[key] = original(verify=verify, cert=cert, trust_env=trust_env)
        return shared[key]

    patch = pytest.MonkeyPatch()
    patch.setattr(transport, "create_ssl_context", create_ssl_context)
    yield
    patch.undo()


@pytest.fixture(autouse=True)
def _reset_mattermost_hint_cache():
    """Leeg de in-process rate-limit-cache van de Mattermost-ingest.

    ``_unlinked_hint_sent_at`` is module-level state. Zonder deze reset
    bepaalt de testvolgorde of een test die een mention in een ongekoppeld
    kanaal verwerkt nog een uitleg-reply ziet.
    """
    from bouwmeester.services import mattermost_ingest_service

    mattermost_ingest_service._unlinked_hint_sent_at.clear()
    yield
    mattermost_ingest_service._unlinked_hint_sent_at.clear()


@pytest.fixture(autouse=True)
def _no_agenda_left_over():
    """The agenda of the Kamer is kept in the process for five minutes.

    A test must not find the agenda another test put there.
    """
    from bouwmeester.api.routes import debatten

    debatten.UPCOMING.clear()
    yield
    debatten.UPCOMING.clear()


@pytest.fixture(autouse=True)
def blob_root(tmp_path_factory):
    """Every test gets its own empty bijlagen store, in a temporary directory.

    Without it an upload in a test would land wherever the configured store
    points, which on a developer machine is ``/data/bijlagen`` or a bucket.
    Tests that look at the files themselves take this fixture for the path.
    """
    from bouwmeester.core.blob_store import LocalBlobStore, set_blob_store

    root = tmp_path_factory.mktemp("bijlagen")
    set_blob_store(LocalBlobStore(root))
    yield root
    set_blob_store(None)


@pytest.fixture(autouse=True)
async def _dispose_global_engine():
    """Dispose the module-level engine after each test.

    The middleware (auth_required) and health endpoints open their own DB
    sessions via the global ``async_session`` / ``engine`` from
    ``core.database``.  Pool connections created during a test get bound
    to that test's event loop.  If the next test runs on a *different*
    loop the stale connections cause "attached to a different loop"
    errors.  Disposing the engine between tests drops all pooled
    connections and avoids the cross-loop issue.
    """
    yield
    from bouwmeester.core.database import engine, session_engine

    await engine.dispose()
    await session_engine.dispose()


class InMemorySessionStore(SessionStore):
    """Simple in-memory session store for tests (no DB connections)."""

    def __init__(self) -> None:
        self._data: dict[str, dict[str, Any]] = {}

    async def get(self, session_id: str) -> dict[str, Any] | None:
        return self._data.get(session_id)

    async def set(self, session_id: str, data: dict[str, Any]) -> None:
        self._data[session_id] = data

    async def delete(self, session_id: str) -> None:
        self._data.pop(session_id, None)

    async def cleanup(self) -> int:
        return 0


# ---------------------------------------------------------------------------
# Session-scoped fixtures: engine + app created once for the whole test run
# ---------------------------------------------------------------------------


@pytest.fixture(scope="session")
def _test_engine():
    """Create one async engine for the entire test session."""
    engine = create_async_engine(
        settings.DATABASE_URL,
        echo=False,
        poolclass=NullPool,
    )
    yield engine
    # Engine disposal happens in an async fixture below


@pytest.fixture(scope="session")
def _test_app():
    """Create the FastAPI app once for the entire test session."""
    from bouwmeester.core.app import create_app

    return create_app()


# ---------------------------------------------------------------------------
# Per-test fixtures
# ---------------------------------------------------------------------------


@pytest.fixture
async def db_session(_test_engine):
    """Yield a session wrapped in a transaction that is rolled back after the test."""
    async with _test_engine.connect() as conn:
        txn = await conn.begin()
        session = AsyncSession(bind=conn, expire_on_commit=False)
        # Clear migration-seeded schema rules so tests start with a clean
        # slate (the data migration populates default rules).
        await session.execute(text("DELETE FROM edge_schema_rule"))
        try:
            yield session
        finally:
            await session.close()
            await txn.rollback()


def _find_session_middleware(app):
    """Walk the middleware stack to find the ServerSideSessionMiddleware instance."""
    mw = app.middleware_stack
    while mw is not None:
        if isinstance(mw, ServerSideSessionMiddleware):
            return mw
        mw = getattr(mw, "app", None)
    return None


@pytest.fixture
async def client(db_session: AsyncSession, _test_app):
    """HTTPX async client talking to the FastAPI app with overridden DB session.

    Automatically obtains a CSRF token and injects it into all
    state-changing requests so existing tests pass without modification.
    """
    app = _test_app

    async def _override_get_db():
        with as_request(db_session):
            yield db_session

    app.dependency_overrides[get_db] = _override_get_db

    # Use an in-memory session store to avoid opening extra DB connections.
    mem_store = InMemorySessionStore()
    app.state.session_store = mem_store

    # Patch the session middleware's store directly on the already-built
    # middleware stack instance — avoids expensive build_middleware_stack().
    session_mw = _find_session_middleware(app)
    original_store = None
    if session_mw is not None:
        original_store = session_mw.store
        session_mw.store = mem_store

    transport = ASGITransport(app=app)

    csrf = {"token": ""}

    async def _inject_csrf(request):
        if request.method in ("POST", "PUT", "PATCH", "DELETE") and csrf["token"]:
            request.headers["X-CSRF-Token"] = csrf["token"]

    async with AsyncClient(
        transport=transport,
        base_url="http://test",
        event_hooks={"request": [_inject_csrf]},
    ) as ac:
        # Bootstrap: GET to obtain CSRF cookie (uses in-memory store, no DB).
        init_resp = await ac.get("/api/auth/status")
        for cookie_header in init_resp.headers.get_list("set-cookie"):
            if cookie_header.startswith("bm_csrf="):
                csrf["token"] = cookie_header.split("=", 1)[1].split(";")[0]
                break
        yield ac

    app.dependency_overrides.clear()
    # Restore original store so the shared app is clean for the next test
    if session_mw is not None and original_store is not None:
        session_mw.store = original_store


@pytest.fixture
async def sample_node(db_session: AsyncSession):
    """Create a corpus node (dossier) for testing."""
    from bouwmeester.models.corpus_node import CorpusNode

    node = CorpusNode(
        id=uuid.uuid4(),
        title="Test dossier",
        node_type="dossier",
        description="Testomschrijving",
        status="actief",
    )
    db_session.add(node)
    await db_session.flush()
    return node


@pytest.fixture
async def second_node(db_session: AsyncSession):
    """Create a second corpus node (doel) for testing."""
    from bouwmeester.models.corpus_node import CorpusNode

    node = CorpusNode(
        id=uuid.uuid4(),
        title="Test doel",
        node_type="doel",
        description="Doelomschrijving",
        status="actief",
    )
    db_session.add(node)
    await db_session.flush()
    return node


@pytest.fixture
def create_person(db_session: AsyncSession):
    """Factory fixture for creating test persons.

    Usage::

        person = await create_person()
        person = await create_person(naam="Klaas", functie="manager")
    """
    from bouwmeester.models.person import Person
    from bouwmeester.models.person_email import PersonEmail

    async def _create(
        naam: str = "Test Persoon",
        prefix: str = "test",
        functie: str = "beleidsmedewerker",
        **kwargs: Any,
    ) -> Person:
        uid = uuid.uuid4()
        email = f"{prefix}-{uid.hex[:8]}@example.com"
        person = Person(
            id=uid,
            naam=naam,
            email=email,
            functie=functie,
            is_active=True,
            **kwargs,
        )
        db_session.add(person)
        await db_session.flush()
        db_session.add(PersonEmail(person_id=person.id, email=email, is_default=True))
        await db_session.flush()
        return person

    return _create


@pytest.fixture
async def sample_person(create_person):
    """Create a person for testing."""
    return await create_person(
        naam="Jan Tester", prefix="jan", functie="beleidsmedewerker"
    )


@pytest.fixture
async def second_person(create_person):
    """Create a second person for testing."""
    return await create_person(naam="Piet Tester", prefix="piet", functie="adviseur")


@pytest.fixture
async def sample_edge_type(db_session: AsyncSession):
    """Create an edge type for testing."""
    from bouwmeester.models.edge_type import EdgeType

    et = EdgeType(
        id=f"test_relatie_{uuid.uuid4().hex[:8]}",
        label_nl="Test relatie",
        label_en="Test relation",
        description="Een test relatie",
        is_custom=True,
    )
    db_session.add(et)
    await db_session.flush()
    return et


@pytest.fixture
async def sample_edge(
    db_session: AsyncSession, sample_node, second_node, sample_edge_type
):
    """Create an edge between sample_node and second_node."""
    from bouwmeester.models.edge import Edge

    edge = Edge(
        id=uuid.uuid4(),
        from_node_id=sample_node.id,
        to_node_id=second_node.id,
        edge_type_id=sample_edge_type.id,
        weight=1.0,
        description="Test edge",
    )
    db_session.add(edge)
    await db_session.flush()
    return edge


@pytest.fixture
async def sample_organisatie(db_session: AsyncSession):
    """Create an organisatie-eenheid for testing."""
    from bouwmeester.models.org_naam import OrganisatieEenheidNaam
    from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid

    org = OrganisatieEenheid(
        id=uuid.uuid4(),
        naam="Test Ministerie",
        type="ministerie",
        beschrijving="Een test ministerie",
    )
    db_session.add(org)
    await db_session.flush()
    db_session.add(
        OrganisatieEenheidNaam(
            eenheid_id=org.id, naam=org.naam, geldig_van=date.today()
        )
    )
    await db_session.flush()
    return org


@pytest.fixture
async def child_organisatie(db_session: AsyncSession, sample_organisatie):
    """Create a child organisatie-eenheid for testing."""
    from bouwmeester.models.org_naam import OrganisatieEenheidNaam
    from bouwmeester.models.org_parent import OrganisatieEenheidParent
    from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid

    org = OrganisatieEenheid(
        id=uuid.uuid4(),
        naam="Test Directie",
        type="directie",
        parent_id=sample_organisatie.id,
        beschrijving="Een test directie",
    )
    db_session.add(org)
    await db_session.flush()
    db_session.add(
        OrganisatieEenheidNaam(
            eenheid_id=org.id, naam=org.naam, geldig_van=date.today()
        )
    )
    db_session.add(
        OrganisatieEenheidParent(
            eenheid_id=org.id,
            parent_id=sample_organisatie.id,
            geldig_van=date.today(),
        )
    )
    await db_session.flush()
    return org


@pytest.fixture
async def sample_task(db_session: AsyncSession, sample_node, sample_person):
    """Create a task for testing."""
    from bouwmeester.models.task import Task

    task = Task(
        id=uuid.uuid4(),
        title="Test taak",
        description="Een test taak",
        node_id=sample_node.id,
        assignee_id=sample_person.id,
        status="open",
        priority="normaal",
    )
    db_session.add(task)
    await db_session.flush()
    return task


@pytest.fixture
async def sample_tag(db_session: AsyncSession):
    """Create a tag for testing."""
    from bouwmeester.models.tag import Tag

    tag = Tag(
        id=uuid.uuid4(),
        name="Test tag",
        description="Een test tag",
    )
    db_session.add(tag)
    await db_session.flush()
    return tag


@pytest.fixture
async def sample_notification(db_session: AsyncSession, sample_person, second_person):
    """Create a notification for testing."""
    from bouwmeester.models.notification import Notification

    notif = Notification(
        id=uuid.uuid4(),
        person_id=sample_person.id,
        type="direct_message",
        title="Test notificatie",
        message="Een test bericht",
        sender_id=second_person.id,
        is_read=False,
    )
    db_session.add(notif)
    await db_session.flush()
    return notif


@pytest.fixture
async def third_person(create_person):
    """Create a third person (manager) for testing."""
    return await create_person(naam="Klaas Manager", prefix="klaas", functie="manager")


@pytest.fixture
async def org_with_manager(db_session: AsyncSession, third_person):
    """Create an org unit with a unit_manager person_role."""
    from bouwmeester.models.org_naam import OrganisatieEenheidNaam
    from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
    from bouwmeester.models.role import PersonRole

    org = OrganisatieEenheid(
        id=uuid.uuid4(),
        naam="Test Afdeling",
        type="afdeling",
        beschrijving="Afdeling met manager",
    )
    db_session.add(org)
    await db_session.flush()
    db_session.add(
        OrganisatieEenheidNaam(
            eenheid_id=org.id, naam=org.naam, geldig_van=date.today()
        )
    )
    db_session.add(
        PersonRole(
            person_id=third_person.id,
            role_id="unit_manager",
            organisatie_eenheid_id=org.id,
            start_datum=date.today() - timedelta(days=30),
        )
    )
    await db_session.flush()
    return org
