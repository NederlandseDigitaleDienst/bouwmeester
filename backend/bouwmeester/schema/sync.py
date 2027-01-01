"""Schemas for Beheer > Sync-status."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict

# What the screen says about a source, the most urgent first.
SyncState = Literal["running", "queued", "held", "failed", "overdue", "ok", "never"]


class SyncRunResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    status: str
    forced: bool
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    size: int | None
    added: int
    changed: int
    ended: int
    warnings: list[str]
    notes: list[str]
    message: str | None


class SyncSourceResponse(BaseModel):
    bron: str
    naam: str
    gebruik: str
    # Hours between two runs; empty for a source that only runs when asked.
    every_hours: int | None
    state: SyncState
    in_use: int
    in_use_label: str
    last_run: SyncRunResponse | None
    last_good_at: datetime | None
    last_change_at: datetime | None
    next_run_at: datetime | None


class SyncStatusResponse(BaseModel):
    sources: list[SyncSourceResponse]
    open_reconciliations: int
    # Mensen die volgens een bron weg zijn, maar nog in een functie staan.
    open_vertrek: int


class SyncChangeResponse(BaseModel):
    id: uuid.UUID
    run_id: uuid.UUID
    action: str
    # The person or organisation it is about, if it still exists.
    onderwerp: str | None
    organisatie: str | None
    before: dict | None
    after: dict | None
    note: str | None
    created_at: datetime


class SyncRequestedResponse(BaseModel):
    bronnen: list[str]
