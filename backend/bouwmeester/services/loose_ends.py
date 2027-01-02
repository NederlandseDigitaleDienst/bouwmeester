"""Take away what points at a thing without a foreign key.

Seven tables name a thing by kind and id, because the id can be of different
tables. The database cannot cascade there, so deleting the thing has to. Every
route that deletes one of those things calls :func:`clear_loose_ends`; a list of
its own in each route is how some of these tables were forgotten.

``tests/test_loose_ends.py`` fails on a new table of this kind that is neither
here nor in :data:`KEPT`.
"""

import uuid
from collections.abc import Collection

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

from bouwmeester.models.github_link import GitHubLink
from bouwmeester.models.mattermost_channel_link import MattermostChannelLink
from bouwmeester.models.mattermost_lidmaatschap import MattermostLidmaatschap
from bouwmeester.models.mattermost_post_link import MattermostPostLink
from bouwmeester.models.parlementair_abonnement import ParlementairAbonnement
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.models.signaalcontext import Signaalcontext
from bouwmeester.models.stakeholder_assessment import StakeholderAssessment

# The columns that hold the kind and the id.
POINTERS: tuple[tuple[InstrumentedAttribute, InstrumentedAttribute], ...] = (
    (ResourcePermission.resource_type, ResourcePermission.resource_id),
    (GitHubLink.scope_type, GitHubLink.scope_id),
    # A channel hangs on one thing (channel_id is unique): left behind, it could
    # not be linked to anything else any more.
    (MattermostChannelLink.scope_type, MattermostChannelLink.scope_id),
    (MattermostLidmaatschap.scope_type, MattermostLidmaatschap.scope_id),
    (ParlementairAbonnement.scope_type, ParlementairAbonnement.scope_id),
    (Signaalcontext.scope_type, Signaalcontext.scope_id),
    (StakeholderAssessment.scope_type, StakeholderAssessment.scope_id),
)

# Stays on purpose: it says which messages were read, so none is read twice.
KEPT = frozenset({MattermostPostLink})


async def clear_loose_ends(
    session: AsyncSession, kind: str, ids: Collection[uuid.UUID]
) -> None:
    """Delete every row that points at these things of this kind."""
    if not ids:
        return
    for kind_column, id_column in POINTERS:
        await session.execute(
            delete(kind_column.class_).where(kind_column == kind, id_column.in_(ids))
        )
