"""The agent that keeps the organisation up to date.

An agent with the role ``organisatie_agent`` changes the tree and the people in
it through the API, under its own name in the audit log.  Two things limit it:

- Its key opens only the routes below (``AuthRequiredMiddleware``).  Deleting,
  merging, roles, addresses and everything outside the organisation are not
  among them, and a new route is closed until someone adds it here.
- What it may do on those routes is decided in ``core/authority.py``
  (``updates_organisation``): no managers, and nobody who can log in.  Those
  changes it files as a proposal (``services/organisatie_voorstellen.py``), and
  a super admin decides.

Only a super admin gives the role.  The limit stays when the role ends, so that
taking rights away never opens more than it closes.
"""

from uuid import UUID

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.personal_api_key import only_these_paths
from bouwmeester.models.role import ORGANISATION_AGENT_ROLE, PersonRole

# Where the middleware notes that the key belongs to such an agent.
LIMITED_KEY = "_limited_to_organisation"

ALLOWED: dict[str, tuple[str, ...]] = {
    "GET": (
        "auth/me",
        "skill.md",
        "organisatie",
        "organisatie-voorstellen",
        "organisatie/search",
        "organisatie/tree-children",
        "organisatie/{id}",
        "organisatie/{id}/personen",
        "organisatie/{id}/history/namen",
        "organisatie/{id}/history/parents",
        "organisatie/{id}/history/managers",
        "people",
        "people/search",
        "people/check-duplicates",
        "people/{id}",
        "people/{id}/organisaties",
        "kringen",
        "orgplaten",
    ),
    "POST": (
        "organisatie",
        "organisatie-voorstellen",
        "organisatie-voorstellen/intrekken",
        "people",
        "people/{id}/organisaties",
    ),
    "PUT": (
        "organisatie/{id}",
        "people/{id}",
        "people/{id}/organisaties/{placement_id}",
    ),
}

_ALLOWED = {method: only_these_paths(paths) for method, paths in ALLOWED.items()}


def may_use(method: str, path: str) -> bool:
    """Whether the key of an organisation agent opens this request at all."""
    pattern = _ALLOWED.get(method)
    return pattern is not None and pattern.fullmatch(path) is not None


async def is_limited_to_organisation(db: AsyncSession, person_id: UUID) -> bool:
    """Whether this agent has the role, had it or will have it."""
    return bool(
        await db.scalar(
            select(
                exists().where(
                    PersonRole.person_id == person_id,
                    PersonRole.role_id == ORGANISATION_AGENT_ROLE,
                )
            )
        )
    )
