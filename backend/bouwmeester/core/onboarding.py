"""Modular onboarding feature registry.

Each onboarding feature defines:
- how to check if it is completed (computed from existing data)
- whether it can be dismissed by the user
- whether it is currently enabled (e.g. Mattermost may be off)

The registry is the single source of truth for which onboarding steps
exist and in what order they are presented.
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.mattermost_user import MattermostUser
from bouwmeester.models.onboarding_dismissal import OnboardingDismissal
from bouwmeester.models.person import Person
from bouwmeester.repositories.org_tree import get_membership_ids

# Type alias for async check functions.
CheckFn = Callable[[AsyncSession, uuid.UUID], Awaitable[bool]]


@dataclass
class OnboardingFeature:
    key: str
    label: str
    order: int
    dismissible: bool
    check_complete: CheckFn
    check_enabled: CheckFn | None = field(default=None)
    blocking: bool = field(default=True)
    # False for a question that a page asks itself: it can be dismissed like
    # the others, but the login status does not work it out.
    in_status: bool = field(default=True)


# ---------------------------------------------------------------------------
# Completion checks
# ---------------------------------------------------------------------------


async def _profile_complete(db: AsyncSession, person_id: uuid.UUID) -> bool:
    result = await db.execute(select(Person.functie).where(Person.id == person_id))
    functie = result.scalar_one_or_none()
    return bool(functie)


async def _klopt_dit_complete(db: AsyncSession, person_id: uuid.UUID) -> bool:
    confirmed = await db.scalar(
        select(Person.profiel_bevestigd_at).where(Person.id == person_id)
    )
    return confirmed is not None


async def _mattermost_complete(db: AsyncSession, person_id: uuid.UUID) -> bool:
    result = await db.execute(
        select(MattermostUser.id).where(MattermostUser.person_id == person_id)
    )
    return result.scalar_one_or_none() is not None


async def _naam_en_foto_complete(db: AsyncSession, person_id: uuid.UUID) -> bool:
    """Done once the person made their choice and any photo they have was
    consented to for everyone who could see it now (circles grow)."""
    from bouwmeester.models.person_foto import PersonFoto
    from bouwmeester.services.foto_service import (
        kringen_voor_toestemming,
        toestemming_actueel,
    )
    from bouwmeester.services.kring_service import kring_index

    person = await db.get(Person, person_id)
    if person is None or person.privacykeuze_at is None:
        return False
    foto = await db.get(PersonFoto, person_id)
    if foto is None:
        return True
    scopes = kringen_voor_toestemming(await kring_index(db), person_id)
    return toestemming_actueel(foto, scopes)


async def _foto_herinnering_complete(db: AsyncSession, person_id: uuid.UUID) -> bool:
    """Nothing to remind of with a photo, or after "Niet meer tonen" at the step
    that asks for one."""
    from bouwmeester.models.person_foto import PersonFoto

    if await db.get(PersonFoto, person_id) is not None:
        return True
    return await _dismissed_for_good(db, person_id, "naam_en_foto")


async def _dismissed_for_good(
    db: AsyncSession, person_id: uuid.UUID, feature_key: str
) -> bool:
    found = await db.scalar(
        select(OnboardingDismissal.id).where(
            OnboardingDismissal.person_id == person_id,
            OnboardingDismissal.feature_key == feature_key,
        )
    )
    return found is not None


async def _app_complete(db: AsyncSession, person_id: uuid.UUID) -> bool:
    """Done while the person opened the installed app not too long ago."""
    from bouwmeester.services.app_gebruik import used_recently

    return used_recently(
        await db.scalar(select(Person.app_geopend_op).where(Person.id == person_id))
    )


async def _intro_handleiding_complete(_db: AsyncSession, _person_id: uuid.UUID) -> bool:
    """Informational — never auto-completes; must be dismissed."""
    return False


# ---------------------------------------------------------------------------
# Enabled checks
# ---------------------------------------------------------------------------


async def _mattermost_enabled(db: AsyncSession, _person_id: uuid.UUID) -> bool:
    """Check whether Mattermost integration is turned on."""
    from bouwmeester.services.mattermost_service import MattermostService

    svc = MattermostService(db)
    return await svc.is_enabled()


async def _has_functie_and_team(db: AsyncSession, person_id: uuid.UUID) -> bool:
    """Something to confirm: without these the profile step asks for them."""
    return await _profile_complete(db, person_id) and bool(
        await get_membership_ids(db, person_id)
    )


async def _in_een_kring(db: AsyncSession, person_id: uuid.UUID) -> bool:
    """Only people in a circle have a smoelenboek to appear in."""
    from bouwmeester.services.kring_service import kringen_van

    return bool(await kringen_van(db, person_id))


# ---------------------------------------------------------------------------
# Feature registry
# ---------------------------------------------------------------------------

ONBOARDING_FEATURES: list[OnboardingFeature] = [
    OnboardingFeature(
        key="profile",
        label="Profiel",
        order=10,
        dismissible=False,
        check_complete=_profile_complete,
    ),
    # Once, for who was here already. Who fills in the profile step just did.
    OnboardingFeature(
        key="klopt_dit",
        label="Klopt dit nog?",
        order=12,
        dismissible=True,
        check_complete=_klopt_dit_complete,
        check_enabled=_has_functie_and_team,
    ),
    OnboardingFeature(
        key="naam_en_foto",
        label="Naam en foto",
        order=15,
        dismissible=True,
        check_complete=_naam_en_foto_complete,
        check_enabled=_in_een_kring,
    ),
    OnboardingFeature(
        key="mattermost",
        label="Mattermost",
        order=20,
        dismissible=True,
        check_complete=_mattermost_complete,
        check_enabled=_mattermost_enabled,
    ),
    # A suggestion, last of all: on its own it waits in the banner, it never
    # opens the wizard (OnboardingGate).
    OnboardingFeature(
        key="app",
        label="App op je telefoon",
        order=30,
        dismissible=True,
        check_complete=_app_complete,
    ),
    # The one reminder in the smoelenboek for who went on without a photo.
    OnboardingFeature(
        key="foto_herinnering",
        label="Foto in het smoelenboek",
        order=90,
        dismissible=True,
        check_complete=_foto_herinnering_complete,
        blocking=False,
        in_status=False,
    ),
    OnboardingFeature(
        key="intro_handleiding",
        label="Introductie",
        order=100,
        dismissible=True,
        check_complete=_intro_handleiding_complete,
        blocking=False,
    ),
]

_FEATURES_BY_KEY: dict[str, OnboardingFeature] = {f.key: f for f in ONBOARDING_FEATURES}


def get_feature(key: str) -> OnboardingFeature | None:
    return _FEATURES_BY_KEY.get(key)


async def wants_foto_herinnering(db: AsyncSession, person_id: uuid.UUID) -> bool:
    """Whether the smoelenboek asks this member of a circle for a photo."""
    return not (
        await _foto_herinnering_complete(db, person_id)
        or await _dismissed_for_good(db, person_id, "foto_herinnering")
    )


async def get_pending_onboarding_features(
    db: AsyncSession,
    person_id: uuid.UUID,
    session_dismissed: set[str] | None = None,
) -> list[dict]:
    """Return the list of onboarding features that still need attention.

    Features are skipped when:
    - not enabled (check_enabled returns False)
    - already completed (check_complete returns True)
    - dismissed in this session (session_dismissed)
    - permanently dismissed (onboarding_dismissal table)
    """
    if session_dismissed is None:
        session_dismissed = set()

    # Fetch all permanent dismissals for this person in one query.
    result = await db.execute(
        select(OnboardingDismissal.feature_key).where(
            OnboardingDismissal.person_id == person_id
        )
    )
    permanent_dismissed = {row[0] for row in result.all()}

    pending: list[dict] = []
    for feature in sorted(ONBOARDING_FEATURES, key=lambda f: f.order):
        if not feature.in_status:
            continue

        # Skip disabled features.
        if feature.check_enabled is not None:
            if not await feature.check_enabled(db, person_id):
                continue

        # Skip completed features.
        if await feature.check_complete(db, person_id):
            continue

        # Skip dismissed features (session or permanent).
        if feature.key in session_dismissed or feature.key in permanent_dismissed:
            continue

        pending.append(
            {
                "key": feature.key,
                "label": feature.label,
                "dismissible": feature.dismissible,
                "blocking": feature.blocking,
            }
        )

    return pending
