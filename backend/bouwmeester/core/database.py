from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from bouwmeester.core.config import get_settings

settings = get_settings()

# For every engine on this database: production keeps its tables in a schema of
# its own, and without this an engine looks in `public`.
connect_args: dict = {}
if settings.DATABASE_SCHEMA:
    connect_args["server_settings"] = {"search_path": settings.DATABASE_SCHEMA}

engine = create_async_engine(
    settings.DATABASE_URL,
    echo=settings.DEBUG,
    pool_pre_ping=True,
    pool_size=10,
    max_overflow=20,
    pool_recycle=1800,
    pool_timeout=30,
    connect_args=connect_args,
)

async_session = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)

# Login sessions have connections of their own.  The session is saved while the
# answer goes out, and the request then still holds a connection of the pool
# above.  From one pool, thirty requests at once would all wait for a second one.
session_engine = create_async_engine(
    settings.DATABASE_URL,
    pool_pre_ping=True,
    pool_size=3,
    max_overflow=7,
    pool_recycle=1800,
    pool_timeout=30,
    connect_args=connect_args,
)

login_session = async_sessionmaker(session_engine, class_=AsyncSession)


class Base(DeclarativeBase):
    pass


# Where a session keeps whose eyes it looks through (core/visibility.py).  With
# the key and no viewer yet, a query on a table with a rule is refused; without
# the key the session works for the system.
VIEWER_KEY = "viewer"


def request_session(session: AsyncSession) -> AsyncSession:
    """Mark a session as working for a person: it has to know which one."""
    session.info[VIEWER_KEY] = None
    return session


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with async_session() as session:
        request_session(session)
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise


async def init_db() -> None:
    """Initialize database connection pool."""
    async with engine.begin() as conn:
        await conn.run_sync(lambda _: None)


async def close_db() -> None:
    """Dispose database engine and connection pool."""
    await engine.dispose()
    await session_engine.dispose()
