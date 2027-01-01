"""Every source the app reads from outside, in the order in which they run.

To add one: write a module with a ``fetch`` and an ``apply``, and add it here.
Running, guarding, recording, the schedule and the screen follow from that.

The order matters.  TOOI makes the organisations the others hang things on, and
Members of Parliament come before the cabinet, whose members often were one.
"""

from __future__ import annotations

from datetime import timedelta

from sqlalchemy import ColumnElement, Select, func, select

from bouwmeester.models.org_email_domein import OrganisatieEmailDomein
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person import Person
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.services.abd_scrape import apply_benoemingen, fetch_benoemingen
from bouwmeester.services.historische_kabinetten_sync import (
    apply_historische_kabinetten,
    fetch_historische_kabinetten,
    tel_bewindspersonen,
)
from bouwmeester.services.kabinet_sync import apply_kabinet, fetch_kabinet
from bouwmeester.services.onderwijsinstellingen_sync import (
    apply_onderwijsinstellingen,
    fetch_onderwijsinstellingen,
)
from bouwmeester.services.organogram_scrape import apply_organogram, fetch_organogram
from bouwmeester.services.overheidsregister_sync import apply_register, fetch_register
from bouwmeester.services.rio_sync import apply_rio, fetch_rio
from bouwmeester.services.syncs.base import DAILY, WEEKLY, SyncSource
from bouwmeester.services.tk_persoon_sync import apply_kamerleden, fetch_kamerleden
from bouwmeester.services.tooi_sync import apply_tooi, fetch_tooi
from bouwmeester.services.wikidata_qid_sync import apply_wikidata, fetch_wikidata


def _eenheden(*conditions: ColumnElement[bool]) -> Select[tuple[int]]:
    return select(func.count(OrganisatieEenheid.id)).where(
        OrganisatieEenheid.geldig_tot.is_(None), *conditions
    )


def _plaatsingen(bron: str, *, current: bool = True) -> Select[tuple[int]]:
    ended = PersonOrganisatieEenheid.eind_datum
    return select(func.count(PersonOrganisatieEenheid.person_id.distinct())).where(
        PersonOrganisatieEenheid.bron == bron,
        ended.is_(None) if current else ended.is_not(None),
    )


SOURCES: tuple[SyncSource, ...] = (
    SyncSource(
        bron="tooi",
        naam="Overheidsorganisaties (TOOI)",
        gebruik="Ministeries, gemeenten, provincies, zbo's en andere organisaties.",
        fetch=fetch_tooi,
        apply=apply_tooi,
        in_use=_eenheden(OrganisatieEenheid.tooi_uri.is_not(None)),
        in_use_label="organisaties",
        every=WEEKLY,
        min_size=500,
        min_share_of_last=0.9,
        max_ended_share=0.05,
    ),
    SyncSource(
        bron="overheidsregister",
        naam="Register van Overheidsorganisaties",
        gebruik="Website, OIN, KvK-nummer en fte bij organisaties.",
        fetch=fetch_register,
        apply=apply_register,
        in_use=_eenheden(OrganisatieEenheid.oin.is_not(None)),
        in_use_label="organisaties met OIN",
        every=WEEKLY,
        min_size=500,
    ),
    SyncSource(
        bron="rio",
        naam="Internetdomeinen (RIO)",
        gebruik="Herkent aan een e-mailadres bij welke organisatie iemand hoort.",
        fetch=fetch_rio,
        apply=apply_rio,
        in_use=select(func.count(OrganisatieEmailDomein.id)).where(
            OrganisatieEmailDomein.bron == "rio"
        ),
        in_use_label="domeinen",
        every=WEEKLY,
        min_size=1000,
    ),
    SyncSource(
        bron="organogram",
        naam="Organogrammen van ministeries",
        gebruik="Directoraten-generaal en directies onder de ministeries.",
        fetch=fetch_organogram,
        apply=apply_organogram,
        in_use=_eenheden(OrganisatieEenheid.bron == "organogram_scrape"),
        in_use_label="onderdelen",
        every=WEEKLY,
        min_size=100,
        max_added_share=0.25,
        always_fine=15,
    ),
    SyncSource(
        bron="tk_odata",
        naam="Kamerleden",
        gebruik="Leden van de Tweede en Eerste Kamer, met hun fractie.",
        fetch=fetch_kamerleden,
        apply=apply_kamerleden,
        in_use=_plaatsingen("tk_odata"),
        in_use_label="Kamerleden",
        every=DAILY,
        min_size=180,
        min_share_of_last=0.9,
        # A new Chamber replaces half of it at once.
        always_fine=15,
    ),
    SyncSource(
        bron="kabinet",
        naam="Kabinet",
        gebruik="Ministers en staatssecretarissen bij hun ministerie.",
        fetch=fetch_kabinet,
        apply=apply_kabinet,
        in_use=_plaatsingen("kabinet_yaml"),
        in_use_label="bewindspersonen",
        every=DAILY,
        min_size=15,
    ),
    SyncSource(
        bron="abd_scrape",
        naam="Benoemingen topambtenaren (ABD)",
        gebruik="Nieuwe directeuren en directeuren-generaal bij hun organisatie.",
        fetch=fetch_benoemingen,
        apply=apply_benoemingen,
        in_use=_plaatsingen("abd_scrape"),
        in_use_label="topambtenaren",
        every=DAILY,
        min_size=5,
        # Counts news items, and there are few in summer.
        min_share_of_last=0.3,
    ),
    SyncSource(
        bron="wikidata",
        naam="Wikidata",
        gebruik="Verwijzing naar Wikidata bij Kamerleden en bewindspersonen.",
        fetch=fetch_wikidata,
        apply=apply_wikidata,
        in_use=select(func.count(Person.id)).where(Person.wikidata_qid.is_not(None)),
        in_use_label="politici",
        # It asks for what is missing, so nothing is a fine answer.
        size=lambda _feed: None,
        every=WEEKLY,
    ),
    SyncSource(
        bron="historische_kabinetten",
        naam="Eerdere kabinetten",
        gebruik="Bewindspersonen van voor het huidige kabinet, uit een vaste lijst.",
        fetch=fetch_historische_kabinetten,
        apply=apply_historische_kabinetten,
        in_use=_plaatsingen("kabinet_yaml", current=False),
        in_use_label="oud-bewindspersonen",
        size=tel_bewindspersonen,
        timeout=timedelta(minutes=2),
    ),
    SyncSource(
        bron="onderwijs",
        naam="Universiteiten en hogescholen",
        gebruik="Onderwijsinstellingen, uit een vaste lijst.",
        fetch=fetch_onderwijsinstellingen,
        apply=apply_onderwijsinstellingen,
        in_use=_eenheden(OrganisatieEenheid.type.in_(("universiteit", "hogeschool"))),
        in_use_label="instellingen",
        timeout=timedelta(minutes=2),
    ),
)

SOURCES_BY_BRON = {source.bron: source for source in SOURCES}
