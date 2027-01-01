"""Who employs someone, when that is not the eenheid they work in."""

from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid


def korte_naam(eenheid: OrganisatieEenheid | None) -> str | None:
    """The afkorting: "ODI" says more on a small card than the name in full."""
    return (eenheid.afkorting or eenheid.naam) if eenheid else None


async def checked_werkgever(
    db: AsyncSession,
    *,
    eenheid_id: UUID,
    dienstverband: str,
    werkgever_id: UUID | None,
) -> OrganisatieEenheid | None:
    """The employer that goes with this placement, or an error that says why not."""
    if werkgever_id is None:
        return None
    if dienstverband == "in_dienst":
        raise HTTPException(
            400,
            "Wie hier in dienst is, heeft geen andere werkgever. "
            "Kies een ander dienstverband.",
        )
    if werkgever_id == eenheid_id:
        raise HTTPException(
            400,
            "De werkgever is de eenheid zelf. Kies 'In dienst' of een andere "
            "organisatie.",
        )
    werkgever = await db.get(OrganisatieEenheid, werkgever_id)
    if werkgever is None:
        raise HTTPException(400, "Werkgever niet gevonden")
    return werkgever
