"""Pydantic schemas for AccessRequest."""

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class AccessRequestCreate(BaseModel):
    email: EmailStr
    naam: str = Field(max_length=200)
    oude_email: EmailStr | None = None


class PossibleProfile(BaseModel):
    """A profile that may belong to who asks, for the admin to recognise."""

    id: UUID
    naam: str
    functie: str | None = None
    email: str | None = None
    eenheden: list[str] = []
    last_seen_at: datetime | None = None


class AccessRequestResponse(BaseModel):
    id: UUID
    email: str
    naam: str
    status: str
    requested_at: datetime
    reviewed_at: datetime | None = None
    reviewed_by_id: UUID | None = None
    deny_reason: str | None = None
    oude_email: str | None = None
    gekoppeld_person_id: UUID | None = None
    # Of a pending request, and the profiles only for a super admin.
    mogelijke_profielen: list[PossibleProfile] = []
    houdt_profiel: bool = False
    alleen_systeembeheerder: bool = False

    model_config = ConfigDict(from_attributes=True)


class AccessRequestStatusResponse(BaseModel):
    """Public response for checking request status."""

    has_pending: bool
    status: str | None = None
    deny_reason: str | None = None


class AccessRequestReviewRequest(BaseModel):
    action: str = Field(pattern="^(approve|deny)$")
    deny_reason: str | None = Field(None, max_length=500)
    koppel_person_id: UUID | None = Field(
        None, description="Bestaand profiel dat deze login krijgt, bij goedkeuren"
    )
