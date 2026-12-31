"""Pydantic schemas for personal API keys."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import BaseModel, ConfigDict, StringConstraints


class PersonalApiKeyCreate(BaseModel):
    naam: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ]


class PersonalApiKeyResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    naam: str
    hint: str
    created_at: datetime
    expires_at: datetime
    last_used_at: datetime | None = None


class PersonalApiKeyCurrent(BaseModel):
    """What a key may know about itself. It stops at the earliest of the two."""

    naam: str
    expires_at: datetime
    # Moves along every time the person uses the app; empty only in local dev.
    login_needed_before: datetime | None


class PersonalApiKeyCreated(PersonalApiKeyResponse):
    """The only answer that holds the key itself."""

    api_key: str


class PersonalApiKeyAdminResponse(PersonalApiKeyResponse):
    person_id: UUID
    person_naam: str
