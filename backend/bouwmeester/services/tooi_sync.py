"""TOOI-waardelijsten sync.

Haalt de acht `rwc_*_compleet` JSON-bestanden uit de repository van KOOP/Logius.
Welke versie de nieuwste is, staat daar in een manifest per lijst; de website
standaarden.overheid.nl toont dezelfde bestanden en is niet nodig. De sync filtert
historische versies eruit en upsert de rest als `OrganisatieEenheid`.
Parent-resolutie hangt elk type onder de juiste synthetische groep (gemeenten ->
'Gemeenten', etc.) of onder een ministerie voor ZBO/agentschap waar TOOI dat
aangeeft.

Soft-delete: organisaties die uit de feed verdwijnen krijgen `geldig_tot=today`.
Conflict: wanneer een handmatige rij dezelfde naam heeft, schrijven we een
`pending_reconciliation` record en laten beide rijen bestaan -- mens beslist.

Een lege of ingekorte feed en een ronde die te veel zou beëindigen, houdt de
runner tegen (services/syncs/runner.py).
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

import httpx
from lxml import etree
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.text import unescape_html
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.pending_reconciliation import PendingReconciliation
from bouwmeester.models.tooi_sync_log import TooiSyncLog
from bouwmeester.repositories.eenheid_changes import change_eenheid, end_manager_roles
from bouwmeester.services.auto_merge_ministeries import merge_ministries
from bouwmeester.services.syncs.base import SuspiciousResultError, SyncOutcome
from bouwmeester.services.syncs.http import http_client, request

log = logging.getLogger(__name__)

JSON_REPO = "https://repository.officiele-overheidspublicaties.nl/waardelijsten"

# De acht complete waardelijsten en de synthetische-groep-naam waaronder
# instanties die geen eigen ministerie-parent hebben moeten hangen.
RWC_LIJSTEN: tuple[tuple[str, str, str], ...] = (
    # (rwc_naam, default_type, synthetische_parent_naam)
    ("rwc_ministeries_compleet", "ministerie", None),
    ("rwc_zbo_compleet", "zbo", "ZBO's en agentschappen"),
    ("rwc_gemeenten_compleet", "gemeente", "Gemeenten"),
    ("rwc_provincies_compleet", "provincie", "Provincies"),
    ("rwc_waterschappen_compleet", "waterschap", "Waterschappen"),
    (
        "rwc_samenwerkingsorganisaties_compleet",
        "samenwerkingsorganisatie",
        "Samenwerkingsorganisaties",
    ),
    (
        "rwc_caribische_openbare_lichamen_compleet",
        "caribisch_openbaar_lichaam",
        "Caribische openbare lichamen",
    ),
    (
        "rwc_overige_overheidsorganisaties_compleet",
        "overig",
        "ZBO's en agentschappen",
    ),
)

# TOOI organisatiesoort-URIs (uit tooikern-thesaurus). Mapping naar onze
# eigen `type`-codes. Bron: organisaties.overheid.nl en TOOI-thesaurus.
# Onbekende soorten vallen terug op het default_type van de lijst.
ORGANISATIESOORT_NAAR_TYPE: dict[str, str] = {
    # Hoge Colleges van Staat zitten in rwc_overige_overheidsorganisaties.
    # We splitsen ze er handmatig uit obv naam-detectie hieronder.
}

# Naam-fragmenten binnen rwc_overige_overheidsorganisaties die duiden op een
# Hoge College van Staat / rechtspraak / OM. Hierop hangen we ze onder de
# juiste synthetische groep. Matching is case-insensitive substring.
# Vlaggen worden in volgorde gecheckt: HCvS > Rechtspraak > OM > overig.
HCVS_FRAGMENTEN = (
    "raad van state",
    "algemene rekenkamer",
    "nationale ombudsman",
    "kabinet van de koning",
    "tweede kamer",
    "eerste kamer",
    "staten-generaal",
)
RECHTSPRAAK_FRAGMENTEN = (
    "raad voor de rechtspraak",
    "hoge raad",
    "rechtbank",
    "gerechtshof",
    "centrale raad van beroep",
    "college van beroep voor het bedrijfsleven",
)
OM_FRAGMENTEN = (
    "openbaar ministerie",
    "arrondissementsparket",
    "landelijk parket",
    "functioneel parket",
    "ressortsparket",
    "parket-generaal",
    "parket bij de hoge raad",
)


@dataclass(frozen=True)
class TooiOrganisatie:
    """Geparseerde TOOI-rij (huidige versie, geen historisch)."""

    tooi_uri: str
    naam: str
    afkorting: str | None
    organisatiecode: str | None
    organisatiesoort: str | None
    einddatum: date | None
    rwc_lijst: str
    rwc_default_type: str
    rwc_default_parent_synth: str | None


# --- Fetching ---


def nieuwste_json(manifest: bytes) -> str | None:
    """Het pad van de hoogste versie in een manifest, zoals ``6/json/x_6.json``."""
    gevonden: dict[int, str] = {}
    for versie in etree.fromstring(manifest).iter("expression"):
        nummer = versie.get("label", "")
        for item in versie.iterfind("manifestation[@label='json']/item"):
            if nummer.isdecimal() and item.get("_deleted") != "true":
                gevonden[int(nummer)] = f"{nummer}/json/{item.get('label')}"
    return gevonden[max(gevonden)] if gevonden else None


async def _resolve_latest_json_url(client: httpx.AsyncClient, rwc_naam: str) -> str:
    manifest = await request(client, f"{JSON_REPO}/{rwc_naam}/manifest.xml")
    pad = nieuwste_json(manifest.content)
    if pad is None:
        raise SuspiciousResultError(f"Geen versie gevonden van de lijst {rwc_naam}.")
    return f"{JSON_REPO}/{rwc_naam}/{pad}"


def _value(node: dict[str, Any], predicate: str) -> str | None:
    """Pak de @value uit een JSON-LD-style predicate-array."""
    items = node.get(predicate)
    if not items:
        return None
    first = items[0]
    if not isinstance(first, dict):
        return None
    return unescape_html(first.get("@value"))


def _id(node: dict[str, Any], predicate: str) -> str | None:
    """Pak de @id uit een JSON-LD-style predicate-array."""
    items = node.get(predicate)
    if not items:
        return None
    first = items[0]
    return first.get("@id") if isinstance(first, dict) else None


def _is_huidige_versie(node: dict[str, Any]) -> bool:
    """Filter historische versies (HistorischeVersie-type) eruit."""
    types = node.get("@type") or []
    return all(not t.endswith("HistorischeVersie") for t in types) and not (
        _value(node, "https://identifier.overheid.nl/tooi/def/ont/einddatumHV")
    )


def _parse_rwc(
    rwc_naam: str,
    rwc_default_type: str,
    rwc_default_parent_synth: str | None,
    payload: list[dict[str, Any]],
) -> list[TooiOrganisatie]:
    out: list[TooiOrganisatie] = []
    for node in payload:
        if not _is_huidige_versie(node):
            continue
        tooi_uri = node.get("@id")
        if not tooi_uri or not tooi_uri.startswith(
            "https://identifier.overheid.nl/tooi/id/"
        ):
            continue
        # Skip event/metadata-types (Oprichting, Opheffing, Toestandswijziging,
        # Samenvoeging, Uitbreiding, RegisterwaardelijstCompleet, Ontology, Rijk-root).
        types = node.get("@type") or []
        skip_suffixes = (
            "Oprichting",
            "Opheffing",
            "Toestandswijziging",
            "Samenvoeging",
            "Uitbreiding",
            "RegisterwaardelijstCompleet",
            "owl#Ontology",
        )
        if any(t.endswith(skip_suffixes) for t in types):
            continue
        # 'Rijk' is een synthetische root-node binnen rwc_overige; skip
        if any(t.endswith("/Rijk") for t in types):
            continue
        naam = (
            _value(
                node,
                "https://identifier.overheid.nl/tooi/def/ont/voorkeursnaamInclSoort",
            )
            or _value(
                node,
                "https://identifier.overheid.nl/tooi/def/ont/officieleNaamInclSoort",
            )
            or _value(node, "http://www.w3.org/2000/01/rdf-schema#label")
        )
        if not naam or not naam.strip():
            continue
        einddatum_str = _value(
            node, "https://identifier.overheid.nl/tooi/def/ont/einddatum"
        )
        einddatum: date | None = None
        if einddatum_str:
            try:
                einddatum = datetime.fromisoformat(einddatum_str).date()
            except ValueError:
                einddatum = None
        out.append(
            TooiOrganisatie(
                tooi_uri=tooi_uri,
                naam=naam,
                afkorting=_value(
                    node, "https://identifier.overheid.nl/tooi/def/ont/afkorting"
                ),
                organisatiecode=_value(
                    node,
                    "https://identifier.overheid.nl/tooi/def/ont/organisatiecode",
                ),
                organisatiesoort=_id(
                    node,
                    "https://identifier.overheid.nl/tooi/def/ont/organisatiesoort",
                ),
                einddatum=einddatum,
                rwc_lijst=rwc_naam,
                rwc_default_type=rwc_default_type,
                rwc_default_parent_synth=rwc_default_parent_synth,
            )
        )
    return out


async def fetch_tooi(_session: AsyncSession) -> list[TooiOrganisatie]:
    """Haal alle 8 rwc-lijsten op en parse ze."""
    organisaties: list[TooiOrganisatie] = []
    async with http_client() as client:
        for rwc_naam, default_type, default_parent in RWC_LIJSTEN:
            url = await _resolve_latest_json_url(client, rwc_naam)
            log.info("fetching TOOI %s -> %s", rwc_naam, url)
            payload = (await request(client, url)).json()
            lijst = _parse_rwc(rwc_naam, default_type, default_parent, payload)
            if not lijst:
                # Eén lege lijst valt in het totaal niet op, maar zou wel
                # alle provincies of waterschappen beëindigen.
                raise SuspiciousResultError(f"De lijst {rwc_naam} is leeg.")
            organisaties.extend(lijst)
    return organisaties


# --- Type/parent resolutie ---


def _resolveer_type_en_parent(
    org: TooiOrganisatie,
) -> tuple[str, str | None]:
    """Bepaal (type, synthetische_parent_naam) voor een TOOI-organisatie."""
    naam_lower = org.naam.lower()

    if org.rwc_lijst == "rwc_overige_overheidsorganisaties_compleet":
        if any(f in naam_lower for f in HCVS_FRAGMENTEN):
            return ("hoge_college_van_staat", "Hoge Colleges van Staat")
        if any(f in naam_lower for f in RECHTSPRAAK_FRAGMENTEN):
            return ("rechtspraak", "Rechtspraak")
        if any(f in naam_lower for f in OM_FRAGMENTEN):
            return ("openbaar_ministerie", "Openbaar Ministerie")
    return (org.rwc_default_type, org.rwc_default_parent_synth)


# --- Database upsert ---


def _normalize_name(naam: str) -> str:
    """Lower + collapse whitespace + strip type-prefixen.

    TOOI en organogram-scrape gebruiken vaak prefixen (`ministerie van`,
    `DG `, `agentschap `, `zbo `, `directoraat-generaal`) die handmatige
    rijen niet hebben. Voor conflict-detectie strippen we die zodat
    'Digitalisering en Overheidsorganisatie' matcht met
    'DG Digitalisering en Overheidsorganisatie'.

    Aanvullend: koppel-tekens en extra spaties opruimen, en een afkorting-
    suffix tussen haakjes verwijderen ('Rijksvastgoedbedrijf (RVB)' ->
    'Rijksvastgoedbedrijf').
    """
    n = " ".join(naam.lower().split())
    # Verwijder afkorting-suffix: 'naam (AFK)' -> 'naam'
    if n.endswith(")") and "(" in n:
        bracket = n.rfind("(")
        if bracket > 0:
            n = n[:bracket].strip()
    # Strip type-prefixen
    prefixen = (
        "ministerie van ",
        "directoraat-generaal ",
        "directoraat generaal ",
        "dg ",
        "agentschap ",
        "zbo ",
        "stichting ",
    )
    veranderd = True
    while veranderd:
        veranderd = False
        for p in prefixen:
            if n.startswith(p):
                n = n[len(p) :]
                veranderd = True
                break
    return n.strip()


async def _has_actieve_plaatsing(session: AsyncSession, eenheid_id) -> bool:
    """True als er minstens één lopende plaatsing aan deze eenheid hangt."""
    from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid

    result = await session.execute(
        select(PersonOrganisatieEenheid.id)
        .where(
            PersonOrganisatieEenheid.organisatie_eenheid_id == eenheid_id,
            PersonOrganisatieEenheid.eind_datum.is_(None),
        )
        .limit(1)
    )
    return result.scalar_one_or_none() is not None


async def _wat_eraan_hangt(session: AsyncSession, ministerie_id) -> list[str]:
    """Wat een mens eerst moet verplaatsen voor een ministerie kan eindigen.

    Een plaatsing van de kabinetssync telt niet: die sync hangt een bewindspersoon
    zelf aan het ministerie dat de portefeuille overnam.
    """
    from bouwmeester.models.corpus_node import CorpusNode
    from bouwmeester.models.kring import KringEenheid
    from bouwmeester.models.lead import Lead
    from bouwmeester.models.opdracht import Opdracht
    from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
    from bouwmeester.models.resource_permission import ResourcePermission
    from bouwmeester.models.role import PersonRole
    from bouwmeester.models.task import Task
    from bouwmeester.services.kabinet_sync import BRON as KABINET

    soorten = {
        "plaatsingen": (
            PersonOrganisatieEenheid.organisatie_eenheid_id == ministerie_id,
            PersonOrganisatieEenheid.eind_datum.is_(None),
            PersonOrganisatieEenheid.bron.is_distinct_from(KABINET),
        ),
        "eenheden": (
            OrganisatieEenheid.parent_id == ministerie_id,
            OrganisatieEenheid.geldig_tot.is_(None),
        ),
        "nodes": (CorpusNode.organisatie_eenheid_id == ministerie_id,),
        "leads": (Lead.organisatie_eenheid_id == ministerie_id,),
        "taken": (Task.organisatie_eenheid_id == ministerie_id,),
        "opdrachten": (
            or_(
                Opdracht.opdrachtgever_id == ministerie_id,
                Opdracht.opdrachtnemer_eenheid_id == ministerie_id,
            ),
        ),
        "toegangsrechten": (
            ResourcePermission.organisatie_eenheid_id == ministerie_id,
        ),
        # De rol van een leidinggevende stopt met het ministerie mee.
        "rollen": (
            PersonRole.organisatie_eenheid_id == ministerie_id,
            PersonRole.role_id != "unit_manager",
        ),
        "kringen": (KringEenheid.organisatie_eenheid_id == ministerie_id,),
    }
    gevonden = []
    for soort, voorwaarden in soorten.items():
        aantal = await session.scalar(select(func.count()).where(*voorwaarden))
        if aantal:
            gevonden.append(f"{aantal} {soort}")
    return gevonden


async def _existing_by_tooi_uri(
    session: AsyncSession,
) -> dict[str, OrganisatieEenheid]:
    rows = (
        (
            await session.execute(
                select(OrganisatieEenheid).where(
                    OrganisatieEenheid.tooi_uri.is_not(None)
                )
            )
        )
        .scalars()
        .all()
    )
    return {row.tooi_uri: row for row in rows if row.tooi_uri}


async def _existing_manual_by_name(
    session: AsyncSession,
) -> dict[str, OrganisatieEenheid]:
    """Map van genormaliseerde naam -> handmatige rij (voor conflict-detectie)."""
    rows = (
        (
            await session.execute(
                select(OrganisatieEenheid).where(
                    OrganisatieEenheid.bron == "handmatig",
                    OrganisatieEenheid.tooi_uri.is_(None),
                )
            )
        )
        .scalars()
        .all()
    )
    out: dict[str, OrganisatieEenheid] = {}
    for r in rows:
        out[_normalize_name(r.naam)] = r
        if r.afkorting:
            out[r.afkorting.lower()] = r
    return out


async def _existing_synthetic_by_name(
    session: AsyncSession,
) -> dict[str, OrganisatieEenheid]:
    rows = (
        (
            await session.execute(
                select(OrganisatieEenheid).where(
                    OrganisatieEenheid.bron == "synthetisch"
                )
            )
        )
        .scalars()
        .all()
    )
    return {r.naam: r for r in rows}


async def apply_tooi(
    session: AsyncSession, feed: list[TooiOrganisatie], sync_run_id: uuid.UUID
) -> SyncOutcome:
    """Zet de feed in de tabel. Commit niet; dat doet de runner."""
    stats = SyncOutcome()
    # De conflicten van deze ronde. Oudere liggen bij een beheerder.
    nieuwe_conflicten: list[PendingReconciliation] = []

    bestaand = await _existing_by_tooi_uri(session)
    handmatig_per_naam = await _existing_manual_by_name(session)
    synth_per_naam = await _existing_synthetic_by_name(session)

    feed_uris = {o.tooi_uri for o in feed}
    bestaande_actief = [e for e in bestaand.values() if e.geldig_tot is None]
    zou_verdwijnen = [e for e in bestaande_actief if e.tooi_uri not in feed_uris]
    stats.existing = len(bestaande_actief)

    today = date.today()

    met_de_hand: set[str] = set()

    async def wijzig(rij: OrganisatieEenheid, wil: dict[str, Any]) -> set[str]:
        """Neem over wat niemand met de hand wijzigde. Geeft wat er wijzigde."""
        wijziging = await change_eenheid(session, rij, wil, by_sync=True)
        if wijziging.kept:
            met_de_hand.add(rij.naam)
        return set(wijziging.before)

    async def hef_op(rij: OrganisatieEenheid, per: date, reden: str) -> bool:
        """Beëindig een eenheid, met de rol en dus de rechten van wie hem leidt.

        Een rol die zo stopte komt niet vanzelf terug als TOOI de eenheid later
        weer noemt: rechten geeft alleen een mens.
        """
        if not await wijzig(rij, {"geldig_tot": per}):
            return False
        gestopt = await end_manager_roles(session, rij.id, per)
        if gestopt:
            reden += f"; rol van leidinggevende gestopt: {gestopt}"
        session.add(
            TooiSyncLog(
                sync_run_id=sync_run_id,
                bron="tooi",
                action="soft_delete",
                tooi_uri=rij.tooi_uri,
                organisatie_eenheid_id=rij.id,
                note=reden,
            )
        )
        return True

    # Upsert per feed-rij
    for org in feed:
        type_, parent_synth = _resolveer_type_en_parent(org)
        parent_id: uuid.UUID | None = None
        if parent_synth and parent_synth in synth_per_naam:
            parent_id = synth_per_naam[parent_synth].id

        if org.tooi_uri in bestaand:
            # bestaande TOOI-rij: update velden
            row = bestaand[org.tooi_uri]
            before = {
                "naam": row.naam,
                "type": row.type,
                "parent_id": str(row.parent_id) if row.parent_id else None,
                "afkorting": row.afkorting,
            }
            wil = {"naam": org.naam, "type": type_, "afkorting": org.afkorting}
            if parent_id is not None:
                wil["parent_id"] = parent_id
            gewijzigd = await wijzig(row, wil)
            if row.tooi_organisatiesoort != org.organisatiesoort:
                row.tooi_organisatiesoort = org.organisatiesoort
            # Einddatum-merge regels:
            # - TOOI markeert als opgeheven EN onze rij was actief: alleen
            #   overnemen als er GEEN actieve plaatsing aan hangt. Bij een
            #   ministerie kijken we ook naar de rest, en zeggen we wat het is.
            # - TOOI markeert weer als levend: clear geldig_tot.
            if org.einddatum is not None:
                if row.geldig_tot is None:
                    if row.type == "ministerie":
                        hangt_eraan = await _wat_eraan_hangt(session, row.id)
                        in_gebruik = bool(hangt_eraan)
                    else:
                        hangt_eraan = []
                        in_gebruik = await _has_actieve_plaatsing(session, row.id)
                    if in_gebruik and org.einddatum < today:
                        log.info(
                            "TOOI markeert %s als opgeheven %s, maar het is in gebruik",
                            row.naam,
                            org.einddatum,
                        )
                        if hangt_eraan:
                            stats.warnings.append(
                                f"{row.naam} is opgeheven per "
                                f"{org.einddatum:%d-%m-%Y}, maar er hangt nog aan: "
                                f"{', '.join(hangt_eraan)}. Verplaats dat eerst."
                            )
                    elif await hef_op(
                        row, org.einddatum, f"opgeheven per {org.einddatum:%d-%m-%Y}"
                    ):
                        stats.ended += 1
                else:
                    await hef_op(
                        row,
                        org.einddatum,
                        f"einddatum gewijzigd naar {org.einddatum:%d-%m-%Y}",
                    )
            else:
                # Beëindigde TOOI hem eerder, dan leeft hij nu weer.
                await wijzig(row, {"geldig_tot": None})

            if gewijzigd & {"naam", "type", "parent_id"}:
                stats.changed += 1
                session.add(
                    TooiSyncLog(
                        sync_run_id=sync_run_id,
                        bron="tooi",
                        action="rename" if "naam" in gewijzigd else "move",
                        tooi_uri=org.tooi_uri,
                        organisatie_eenheid_id=row.id,
                        before=before,
                        after={
                            "naam": row.naam,
                            "type": row.type,
                            "parent_id": str(row.parent_id) if row.parent_id else None,
                            "afkorting": row.afkorting,
                        },
                    )
                )
            continue

        # Nieuwe rij: check eerst conflict met handmatige
        norm_naam = _normalize_name(org.naam)
        kandidaat = handmatig_per_naam.get(norm_naam)
        if (
            kandidaat is None
            and org.afkorting
            and org.afkorting.lower() in handmatig_per_naam
        ):
            kandidaat = handmatig_per_naam[org.afkorting.lower()]

        nieuw = OrganisatieEenheid(
            naam=org.naam,
            type=type_,
            parent_id=parent_id,
            afkorting=org.afkorting,
            tooi_uri=org.tooi_uri,
            tooi_organisatiesoort=org.organisatiesoort,
            bron="tooi",
            geldig_van=today,
            geldig_tot=org.einddatum,
        )
        session.add(nieuw)
        stats.added += 1
        await session.flush()

        if kandidaat is not None:
            conflict = PendingReconciliation(
                resource_type="organisatie_eenheid",
                handmatige_id=kandidaat.id,
                kandidaat_id=nieuw.id,
                kandidaat_bron="tooi",
                match_reden=(
                    "afkorting"
                    if (
                        org.afkorting
                        and org.afkorting.lower() in handmatig_per_naam
                        and handmatig_per_naam[org.afkorting.lower()].id == kandidaat.id
                    )
                    else "naam_normalized"
                ),
                details={
                    "tooi_naam": org.naam,
                    "tooi_uri": org.tooi_uri,
                    "tooi_afkorting": org.afkorting,
                    "handmatige_naam": kandidaat.naam,
                    "handmatige_afkorting": kandidaat.afkorting,
                },
            )
            session.add(conflict)
            nieuwe_conflicten.append(conflict)
            session.add(
                TooiSyncLog(
                    sync_run_id=sync_run_id,
                    bron="tooi",
                    action="conflict",
                    tooi_uri=org.tooi_uri,
                    organisatie_eenheid_id=nieuw.id,
                    note=(
                        f"Naam-conflict met handmatige rij {kandidaat.id} "
                        f"({kandidaat.naam})"
                    ),
                )
            )
        else:
            session.add(
                TooiSyncLog(
                    sync_run_id=sync_run_id,
                    bron="tooi",
                    action="add",
                    tooi_uri=org.tooi_uri,
                    organisatie_eenheid_id=nieuw.id,
                    after={
                        "naam": org.naam,
                        "type": type_,
                        "afkorting": org.afkorting,
                    },
                )
            )

    # Soft-delete: TOOI-rijen die niet meer in feed zitten
    for row in zou_verdwijnen:
        if await hef_op(row, today, "afwezig in TOOI feed"):
            stats.ended += 1

    await session.flush()
    if met_de_hand:
        stats.notes.append(
            f"In de app met de hand gewijzigd en dus zo gelaten: "
            f"{', '.join(sorted(met_de_hand))}. TOOI zegt iets anders."
        )

    # Een ministerie met dezelfde naam is zeker hetzelfde: die namen zijn uniek.
    # Alleen wat deze ronde zelf aanmaakte; een ouder conflict beslist een mens.
    await merge_ministries(session, nieuwe_conflicten)
    open_gebleven = [c for c in nieuwe_conflicten if c.status == "open"]
    if open_gebleven:
        from bouwmeester.services.sync_notifications import notify_super_admins

        aantal = len(open_gebleven)
        wat = "organisatie bestaat" if aantal == 1 else "organisaties bestaan"
        await notify_super_admins(
            session,
            title=f"{aantal} {wat} waarschijnlijk dubbel",
            message=(
                "Ze zijn met de hand ingevoerd en staan nu ook in TOOI. "
                "Voeg ze samen of negeer ze bij Beheer > Te beoordelen."
            ),
        )
        stats.warnings.append(
            f"{aantal} {wat} waarschijnlijk dubbel, zie Te beoordelen."
        )
    return stats
