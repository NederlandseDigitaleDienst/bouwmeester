"""Pydantic schemas for FCC (Fortes Change Cloud) sync endpoints."""

import enum
from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict


class SyncStatus(enum.StrEnum):
    synced = "synced"
    pending_push = "pending_push"
    pending_pull = "pending_pull"
    conflict = "conflict"
    error = "error"


class SyncDirection(enum.StrEnum):
    inbound = "inbound"
    outbound = "outbound"
    bidirectional = "bidirectional"


class FccConflictResolution(enum.StrEnum):
    use_ours = "use_ours"
    use_theirs = "use_theirs"


class FccSyncTriggerResponse(BaseModel):
    pulled: int
    pushed: int
    contacts_matched: int = 0


class FccSyncLogResponse(BaseModel):
    id: UUID
    opdracht_id: UUID | None = None
    direction: str
    action: str
    details: dict | None = None
    error_message: str | None = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class FccSchemaResponse(BaseModel):
    entity_sets: dict[str, list[str]]


class FccConflictResolveRequest(BaseModel):
    resolution: FccConflictResolution


class FccLastSyncResponse(BaseModel):
    last_synced_at: datetime | None = None
    # Since when FCC cannot be read, and why. Empty when the last round went well.
    failing_since: datetime | None = None
    reden: str | None = None


class FccBegrotingsjaarResponse(BaseModel):
    """Which year the amounts in FCC are about."""

    fcc_jaar: int
    huidig_jaar: int
    # A new year began and nobody confirmed yet that FCC moved along.
    wacht: bool
    # Whether FCC is configured, not whether it answers right now.
    gekoppeld: bool = True


class FccBegrotingsjaarBevestigen(BaseModel):
    begrotingsjaar: int


class FccVerschilReden(enum.StrEnum):
    conflict = "conflict"  # changed here and in FCC
    eigen_bedrag = "eigen_bedrag"  # changed here
    niet_overgenomen = "niet_overgenomen"  # changed in FCC, not here yet
    niet_in_fcc = "niet_in_fcc"
    niet_hier = "niet_hier"
    onleesbaar = "onleesbaar"  # what FCC gives is no amount


class FccBedragen(BaseModel):
    budget: Decimal = Decimal(0)
    gerealiseerd: Decimal = Decimal(0)


class FccVerschil(BaseModel):
    opdracht_id: UUID | None = None
    fcc_id: str
    titel: str
    reden: FccVerschilReden
    ons: FccBedragen
    fcc: FccBedragen


class FccAansluiting(FccBegrotingsjaarResponse):
    """FCC as it is now next to our opdrachten of the confirmed year."""

    ons: FccBedragen
    fcc: FccBedragen
    projecten: int
    # Costs only go up within a year; lower ones mean that FCC started a new one.
    lijkt_omgezet: bool
    verschillen: list[FccVerschil]
