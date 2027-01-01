"""API router registry -- includes all sub-routers under /api."""

from fastapi import APIRouter, Depends

from bouwmeester.api.routes.activity import router as activity_router
from bouwmeester.api.routes.admin import router as admin_router
from bouwmeester.api.routes.admin_sync import router as admin_sync_router
from bouwmeester.api.routes.auth import router as auth_router
from bouwmeester.api.routes.bijlage import router as bijlage_router
from bouwmeester.api.routes.casus_soorten import router as casus_soorten_router
from bouwmeester.api.routes.casussen import router as casussen_router
from bouwmeester.api.routes.chat import router as chat_router
from bouwmeester.api.routes.debat_aankondiging import (
    router as debat_aankondiging_router,
)
from bouwmeester.api.routes.debatten import router as debatten_router
from bouwmeester.api.routes.edge_schema import router as edge_schema_router
from bouwmeester.api.routes.edge_types import router as edge_types_router
from bouwmeester.api.routes.edges import router as edges_router
from bouwmeester.api.routes.eenheid_modules import router as eenheid_modules_router
from bouwmeester.api.routes.fcc import router as fcc_router
from bouwmeester.api.routes.graph import router as graph_router
from bouwmeester.api.routes.import_export import router as import_export_router
from bouwmeester.api.routes.initiatief import router as initiatieven_router
from bouwmeester.api.routes.initiatief_rollen import router as initiatief_rollen_router
from bouwmeester.api.routes.initiatief_update import (
    router as initiatief_updates_router,
)
from bouwmeester.api.routes.issues import initiatief_router as initiatief_vragen_router
from bouwmeester.api.routes.issues import router as issues_router
from bouwmeester.api.routes.kringen import router as kringen_router
from bouwmeester.api.routes.lead_columns import router as lead_columns_router
from bouwmeester.api.routes.lead_update import router as lead_updates_router
from bouwmeester.api.routes.leads import router as leads_router
from bouwmeester.api.routes.llm import router as llm_router
from bouwmeester.api.routes.mattermost import router as mattermost_router
from bouwmeester.api.routes.mattermost_channels import (
    router as mattermost_channels_router,
)
from bouwmeester.api.routes.mattermost_lidmaatschap import (
    router as mattermost_lidmaatschap_router,
)
from bouwmeester.api.routes.mentions import router as mentions_router
from bouwmeester.api.routes.nodes import router as nodes_router
from bouwmeester.api.routes.notifications import router as notifications_router
from bouwmeester.api.routes.onderzoeksverslag import (
    initiatief_router as initiatief_verslag_router,
)
from bouwmeester.api.routes.onderzoeksverslag import router as onderzoeksverslag_router
from bouwmeester.api.routes.opdrachten import router as opdrachten_router
from bouwmeester.api.routes.org_placements import router as org_placements_router
from bouwmeester.api.routes.organisatie import router as organisatie_router
from bouwmeester.api.routes.organisatie_voorstellen import (
    router as organisatie_voorstellen_router,
)
from bouwmeester.api.routes.orgplaat_toegang import router as orgplaat_toegang_router
from bouwmeester.api.routes.orgplaat_vergelijking import (
    router as orgplaat_vergelijking_router,
)
from bouwmeester.api.routes.orgplaten import router as orgplaten_router
from bouwmeester.api.routes.parlementair import router as parlementair_router
from bouwmeester.api.routes.parlementair_abonnement import (
    leads_router as lead_abonnement_router,
)
from bouwmeester.api.routes.parlementair_abonnement import (
    router as parlementair_abonnement_router,
)
from bouwmeester.api.routes.people import router as people_router
from bouwmeester.api.routes.personal_api_keys import (
    router as personal_api_keys_router,
)
from bouwmeester.api.routes.public_initiatief import (
    router as public_initiatief_router,
)
from bouwmeester.api.routes.reconciliation import router as reconciliation_router
from bouwmeester.api.routes.resource_permissions import (
    router as resource_permissions_router,
)
from bouwmeester.api.routes.roles import router as roles_router
from bouwmeester.api.routes.samenwerkingsverband import (
    router as samenwerkingsverband_router,
)
from bouwmeester.api.routes.search import router as search_router
from bouwmeester.api.routes.sharing import router as sharing_router
from bouwmeester.api.routes.skill import router as skill_router
from bouwmeester.api.routes.smoelenboek import router as smoelenboek_router
from bouwmeester.api.routes.stakeholder_assessments import (
    router as stakeholder_assessments_router,
)
from bouwmeester.api.routes.tags import router as tags_router
from bouwmeester.api.routes.task_comments import router as task_comments_router
from bouwmeester.api.routes.tasks import router as tasks_router
from bouwmeester.api.routes.vertrek import router as vertrek_router
from bouwmeester.api.routes.webauthn import router as webauthn_router
from bouwmeester.api.routes.weekbericht import router as weekbericht_router
from bouwmeester.core.visibility import bind_viewer

api_router = APIRouter()

# Routers without a logged-in person to look through: before or outside login.
# Their queries on tables with a visibility rule are refused, unless the route
# says why it may look (core/visibility.py).
_NO_VIEWER = [
    auth_router,
    mattermost_router,
    public_initiatief_router,
    webauthn_router,
]


def _include(router: APIRouter) -> None:
    """Every other route only sees what its person may see."""
    if router in _NO_VIEWER:
        api_router.include_router(router)
    else:
        api_router.include_router(router, dependencies=[Depends(bind_viewer)])


_include(activity_router)
_include(admin_router)
_include(auth_router)
_include(chat_router)
_include(bijlage_router)
_include(edge_schema_router)
_include(edge_types_router)
_include(eenheid_modules_router)
_include(edges_router)
_include(admin_sync_router)
_include(reconciliation_router)
_include(vertrek_router)
_include(organisatie_voorstellen_router)
_include(fcc_router)
_include(graph_router)
_include(initiatieven_router)
_include(initiatief_updates_router)
_include(initiatief_rollen_router)
_include(import_export_router)
_include(lead_columns_router)
_include(leads_router)
_include(lead_updates_router)
_include(casussen_router)
_include(casus_soorten_router)
_include(issues_router)
_include(onderzoeksverslag_router)
_include(initiatief_vragen_router)
_include(initiatief_verslag_router)
_include(task_comments_router)
_include(llm_router)
_include(kringen_router)
# Before mattermost_router: its own paths must win over any /mattermost/{x}.
_include(mattermost_lidmaatschap_router)
_include(weekbericht_router)
_include(mattermost_router)
_include(orgplaten_router)
_include(orgplaat_vergelijking_router)
_include(orgplaat_toegang_router)
_include(smoelenboek_router)
_include(mattermost_channels_router)
_include(mentions_router)
_include(nodes_router)
_include(notifications_router)
_include(opdrachten_router)
_include(org_placements_router)
_include(organisatie_router)
_include(parlementair_router)
_include(debatten_router)
_include(debat_aankondiging_router)
_include(parlementair_abonnement_router)
_include(lead_abonnement_router)
_include(people_router)
_include(personal_api_keys_router)
_include(public_initiatief_router)
_include(resource_permissions_router)
_include(roles_router)
_include(samenwerkingsverband_router)
_include(search_router)
_include(sharing_router)
_include(skill_router)
_include(stakeholder_assessments_router)
_include(tags_router)
_include(tasks_router)
_include(webauthn_router)
