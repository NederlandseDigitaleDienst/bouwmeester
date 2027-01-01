"""Access whitelist — restrict login to a set of allowed email addresses.

The whitelist is stored in the ``whitelist_email`` database table and managed
via the admin UI.

Admin emails are bootstrapped from ``admin_emails.json`` /
``admin_emails.json.age`` — those persons get the ``super_admin`` role.

When the whitelist table is empty, all emails are allowed in local development;
with an identity provider only those of the super admins.

Expected JSON format for admin_emails::

    {"emails": ["user@example.com", "other@example.com"]}
"""

from __future__ import annotations

import json
import logging
import os
from datetime import date
from pathlib import Path
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.config import get_settings
from bouwmeester.core.query_utils import normalize_email

logger = logging.getLogger(__name__)

_SCRIPTS_DIR = Path(__file__).resolve().parent.parent.parent / "scripts"

# Admin seed files
_ADMIN_JSON_PATH = _SCRIPTS_DIR / "admin_emails.json"
_ADMIN_AGE_PATH = _SCRIPTS_DIR / "admin_emails.json.age"

# Module-level cache
_allowed_emails: set[str] | None = None
_whitelist_active: bool = False


# ---------------------------------------------------------------------------
# File loading helpers
# ---------------------------------------------------------------------------


def _load_emails_from_file(json_path: Path, age_path: Path) -> set[str] | None:
    """Load a set of emails from a JSON file or its age-encrypted variant.

    Returns ``None`` when neither file exists (not an error).
    Raises on parse/decrypt errors (fail-closed).
    """
    if json_path.exists():
        with open(json_path) as f:
            data = json.load(f)
        return {normalize_email(e) for e in data.get("emails", [])}

    if os.environ.get("AGE_SECRET_KEY") and age_path.exists():
        from pyrage import decrypt as age_decrypt
        from pyrage import x25519

        identity = x25519.Identity.from_str(os.environ["AGE_SECRET_KEY"])
        decrypted = age_decrypt(age_path.read_bytes(), [identity])
        data = json.loads(decrypted)
        return {normalize_email(e) for e in data.get("emails", [])}

    return None


# ---------------------------------------------------------------------------
# Startup: seed admin emails from file
# ---------------------------------------------------------------------------


async def _get_person_ids_by_emails(
    session: AsyncSession, emails: set[str]
) -> set[UUID]:
    """Return the people the admin seed may promote for the given emails.

    Only ``PersonEmail`` counts: it is unique, while the legacy
    ``Person.email`` column is free text.  And a person who has logged in
    only qualifies when the address is the one their IdP vouched for
    (``oidc_email``): anyone may add an address to their own profile, so
    holding it proves nothing.  A person who never logged in qualifies; the
    first login links only on a verified email.
    """
    from bouwmeester.models.person import Person
    from bouwmeester.models.person_email import PersonEmail

    result = await session.execute(
        select(
            Person.id,
            func.lower(PersonEmail.email),
            Person.oidc_subject,
            Person.oidc_email,
        )
        .join(PersonEmail, PersonEmail.person_id == Person.id)
        .where(func.lower(PersonEmail.email).in_(emails))
    )
    ids: set[UUID] = set()
    for person_id, email, oidc_subject, oidc_email in result.all():
        if oidc_subject is None or (oidc_email or "").lower() == email:
            ids.add(person_id)
        else:
            logger.warning(
                "Admin seed: %s is on person %s, whose login uses another "
                "address; not promoting",
                email,
                person_id,
            )
    return ids


async def _get_existing_emails(session: AsyncSession, emails: set[str]) -> set[str]:
    """Return the subset of *emails* that already exist in the DB."""
    from bouwmeester.models.person_email import PersonEmail

    result = await session.execute(
        select(func.lower(PersonEmail.email)).where(
            func.lower(PersonEmail.email).in_(emails)
        )
    )
    return {row[0] for row in result.all()}


async def seed_admins_from_file(session: AsyncSession) -> int:
    """Ensure admin persons exist and have a ``super_admin`` person_role.

    For each email in the admin seed file:
    - If a Person with that email exists → ensure ``super_admin`` role
    - If not → create a stub Person and assign ``super_admin`` role

    Runs on every startup (idempotent).  Never revokes admin rights.

    Returns the number of newly created person stubs.
    """
    from bouwmeester.models.person import Person
    from bouwmeester.models.person_email import PersonEmail
    from bouwmeester.models.role import PersonRole

    try:
        emails = _load_emails_from_file(_ADMIN_JSON_PATH, _ADMIN_AGE_PATH)
    except Exception:
        logger.exception("Failed to load admin emails file")
        return 0

    if emails is None:
        logger.info("No admin_emails file found — skipping admin seed")
        return 0

    if not emails:
        return 0

    existing_emails = await _get_existing_emails(session, emails)
    missing_emails = emails - existing_emails

    for email in missing_emails:
        person = Person(email=email, naam=email)
        session.add(person)
        await session.flush()
        # Also create PersonEmail row
        session.add(PersonEmail(person_id=person.id, email=email, is_default=True))
    if missing_emails:
        await session.flush()

    # Ensure all admin persons have a super_admin person_role
    refreshed_ids = await _get_person_ids_by_emails(session, emails)
    for person_id in refreshed_ids:
        existing_role = await session.execute(
            select(PersonRole.id).where(
                PersonRole.person_id == person_id,
                PersonRole.role_id == "super_admin",
            )
        )
        if existing_role.scalars().first() is None:
            session.add(
                PersonRole(
                    person_id=person_id,
                    role_id="super_admin",
                    start_datum=date.today(),
                )
            )
    await session.flush()

    logger.info(
        "Admin seed: created %d new person stubs (from %d emails)",
        len(missing_emails),
        len(emails),
    )
    return len(missing_emails)


# ---------------------------------------------------------------------------
# Cache management
# ---------------------------------------------------------------------------


async def refresh_whitelist_cache(session: AsyncSession) -> None:
    """Reload the in-memory whitelist cache from the database.

    When the ``whitelist_email`` table is empty, everyone gets in on a local
    machine.  With an identity provider only the super admins do, so that they
    can fill the list.

    Note: when called from a request handler the data is flushed but not yet
    committed (``get_db`` commits after the handler returns).  Reading from the
    same session sees the flushed data, so the cache is consistent.  In the
    unlikely event that the commit fails afterwards, the cache will contain
    data that was rolled back — this is accepted as a minor edge case that
    self-corrects on the next whitelist mutation or app restart.
    """
    global _allowed_emails, _whitelist_active  # noqa: PLW0603

    from bouwmeester.models.whitelist_email import WhitelistEmail

    result = await session.execute(select(WhitelistEmail.email))
    emails = {normalize_email(row[0]) for row in result.all()}

    if emails:
        _allowed_emails = emails
        _whitelist_active = True
        logger.info("Whitelist cache refreshed from DB (%d emails)", len(emails))
    elif get_settings().OIDC_ISSUER:
        _allowed_emails = await _super_admin_emails(session)
        _whitelist_active = True
        logger.warning(
            "Whitelist table empty — only %d super admin addresses allowed",
            len(_allowed_emails),
        )
    else:
        _allowed_emails = None
        _whitelist_active = False
        logger.info("Whitelist table empty — whitelist inactive (all emails allowed)")


async def _super_admin_emails(session: AsyncSession) -> set[str]:
    from bouwmeester.models.person import Person
    from bouwmeester.models.person_email import PersonEmail
    from bouwmeester.models.role import PersonRole

    admins = select(PersonRole.person_id).where(
        PersonRole.role_id == "super_admin", PersonRole.active_on(date.today())
    )
    own = select(Person.oidc_email).where(Person.id.in_(admins))
    listed = select(PersonEmail.email).where(PersonEmail.person_id.in_(admins))
    rows = [*await session.scalars(own), *await session.scalars(listed)]
    return {normalize_email(e) for e in rows if e}


# ---------------------------------------------------------------------------
# Backwards-compatible sync loader (kept for tests / CLI scripts)
# ---------------------------------------------------------------------------


def load_whitelist() -> None:
    """Set whitelist to inactive (sync, legacy).

    Prefer :func:`refresh_whitelist_cache` for the async DB-backed flow.
    This function is kept for backwards compatibility with scripts/tests.
    """
    global _allowed_emails, _whitelist_active  # noqa: PLW0603

    _allowed_emails = None
    _whitelist_active = False
    logger.info(
        "Whitelist inactive — all emails allowed (use DB-backed cache in production)"
    )


# ---------------------------------------------------------------------------
# Runtime check
# ---------------------------------------------------------------------------


def is_email_allowed(email: str) -> bool:
    """Check whether *email* is on the whitelist.

    Returns ``True`` when the whitelist is not active (no file loaded).
    """
    if not _whitelist_active or _allowed_emails is None:
        return True
    return normalize_email(email) in _allowed_emails
