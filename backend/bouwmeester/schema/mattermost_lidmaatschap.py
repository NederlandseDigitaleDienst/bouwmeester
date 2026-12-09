"""Schemas for Mattermost memberships per eenheid or samenwerkingsverband."""

from uuid import UUID

from pydantic import BaseModel, Field


class LidmaatschapCreate(BaseModel):
    scope_type: str
    scope_id: UUID
    team_id: str = Field(min_length=1, max_length=64)
    channel_ids: list[str] = Field(default_factory=list, max_length=50)
    met_subeenheden: bool = True


class LidmaatschapResponse(BaseModel):
    id: UUID
    scope_type: str
    scope_id: UUID
    team_id: str
    team_naam: str | None = None
    channel_ids: list[str]
    kanaal_namen: list[str]
    met_subeenheden: bool


class LidmaatschapOptieTeam(BaseModel):
    team_id: str
    naam: str
    # None: unknown (Mattermost did not answer).
    bot_mag_toevoegen: bool | None


class LidmaatschapOptieKanaal(BaseModel):
    channel_id: str
    naam: str
    team_id: str
    is_private: bool


class LidmaatschapOpties(BaseModel):
    ingeschakeld: bool
    teams: list[LidmaatschapOptieTeam]
    kanalen: list[LidmaatschapOptieKanaal]


class SyncResultaatResponse(BaseModel):
    toegevoegd: list[str]
    al_lid: list[str]
    mislukt: list[str]
    reden: str | None = None
