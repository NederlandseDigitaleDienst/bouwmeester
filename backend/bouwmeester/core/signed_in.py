"""A dependency for self-scoped routes: the signed-in person, or 401.

Built on ``get_optional_user`` (session, OIDC, API key or the dev person
picker) rather than ``get_current_user``, so it resolves the person the
same way permission checks do.
"""

from typing import Annotated

from fastapi import Depends, HTTPException

from bouwmeester.core.auth import get_optional_user
from bouwmeester.models.person import Person


async def require_signed_in(
    person: Person | None = Depends(get_optional_user),
) -> Person:
    if person is None:
        raise HTTPException(status_code=401, detail="Authentication required")
    return person


SignedInUser = Annotated[Person, Depends(require_signed_in)]
