"""Pydantic schemas for whitelist email management."""

from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class WhitelistEmailCreate(BaseModel):
    email: EmailStr = Field(max_length=254)


class WhitelistEmailResponse(BaseModel):
    id: UUID
    email: str
    added_by: str | None = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class AdminUserResponse(BaseModel):
    id: UUID
    naam: str
    email: str | None = None
    functie: str | None = None
    is_admin: bool = False
    is_active: bool
    last_seen_at: datetime | None = None
    # Only filled for a super admin.
    app_geopend_op: date | None = None

    model_config = ConfigDict(from_attributes=True)


class AdminToggleRequest(BaseModel):
    is_admin: bool
