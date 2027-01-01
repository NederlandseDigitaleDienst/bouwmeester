"""FCC import service - pulls projects from Fortes Change Cloud into Opdrachten."""

import logging
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from bouwmeester.core.config import get_settings
from bouwmeester.core.encryption import decrypt_value, is_unreadable_secret
from bouwmeester.core.text import unescape_html
from bouwmeester.models.app_config import AppConfig
from bouwmeester.models.opdracht import Opdracht, OpdrachtNode
from bouwmeester.models.resource_permission import ResourcePermission
from bouwmeester.schema.fcc import (
    FccAansluiting,
    FccBedragen,
    FccVerschil,
    FccVerschilReden,
    SyncDirection,
    SyncStatus,
)
from bouwmeester.services.fcc_bedragen import (
    FCC_BEDRAG_VELDEN,
    bedrag_wijzigingen,
    fcc_bedragen,
    heeft_geld,
    met_bedragen_van,
    voeg_samen,
)
from bouwmeester.services.fcc_fout import FccUnreadableError, describe_fcc_error
from bouwmeester.services.fcc_jaren import (
    FccStand,
    fcc_stand,
    is_superseded,
    zet_fcc_jaar,
)
from bouwmeester.services.fcc_sync_log_helper import log_fcc_sync

logger = logging.getLogger(__name__)


class FccImportService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.settings = get_settings()
        # Why the last poll could not read FCC.
        self.read_error: FccUnreadableError | None = None

    async def get_config_value(self, key: str) -> str:
        """Get a config value from AppConfig, falling back to settings."""
        result = await self.session.execute(
            select(AppConfig).where(AppConfig.key == key)
        )
        entry = result.scalar_one_or_none()
        if entry and entry.value:
            return decrypt_value(entry.value)
        # Settings returns typed values (bool for FCC_PUSH_ENABLED etc.),
        # convert to str for uniform handling.
        raw = getattr(self.settings, key, "")
        return str(raw) if not isinstance(raw, str) else raw

    async def is_push_enabled(self) -> bool:
        """Check whether push (writing to FCC) is enabled."""
        val = await self.get_config_value("FCC_PUSH_ENABLED")
        return str(val).lower() == "true"

    async def get_client(self):
        """Create an FCC OData client based on configuration.

        Returns the mock client when FCC_USE_MOCK is true (for dev without
        a real FCC environment). Returns None when neither FCC_ODATA_URL
        nor FCC_USE_MOCK is configured.
        """
        use_mock = await self.get_config_value("FCC_USE_MOCK")
        if str(use_mock).lower() == "true":
            from bouwmeester.services.fcc_odata_mock import FccODataMockClient

            return FccODataMockClient()

        url = await self.get_config_value("FCC_ODATA_URL")
        api_key = await self.get_config_value("FCC_API_KEY")

        if not url:
            return None

        from bouwmeester.services.fcc_odata_client import FccODataClient

        return FccODataClient(base_url=url, api_key=api_key)

    async def fetch_projects(self) -> list[dict]:
        """All projects in FCC.

        Raises FccUnreadableError when FCC cannot be read completely.
        """
        client = await self.get_client()
        if client is None:
            return []
        entity_name = await self._entity_name()
        if is_unreadable_secret(await self.get_config_value("FCC_API_KEY")):
            raise FccUnreadableError(
                "De opgeslagen API-sleutel van FCC is niet meer te ontsleutelen. Vul "
                "hem opnieuw in bij Beheer > Omgevingsvariabelen."
            )
        try:
            async with client:
                return await client.fetch_entities(
                    entity_name, orderby="Laatst_gewijzigd_op desc"
                )
        except Exception as exc:
            logger.exception("Error fetching FCC projects")
            raise FccUnreadableError(describe_fcc_error(exc)) from exc

    async def _entity_name(self) -> str:
        return await self.get_config_value("FCC_PROJECT_ENTITY") or "Portfolio_item"

    async def _lock(self) -> None:
        """One import at a time: the worker and a person can both start one."""
        await self.session.execute(
            select(func.pg_advisory_xact_lock(func.hashtext("fcc_import")))
        )

    async def poll_and_import(self) -> int:
        """Poll FCC OData for new/changed projects and import as Opdrachten.

        Returns 0 when nothing changed, and also when FCC cannot be read; then
        ``read_error`` holds why.
        """
        self.read_error = None
        if await self.get_client() is None:
            return 0
        await self._lock()
        try:
            projects = await self.fetch_projects()
        except FccUnreadableError as exc:
            self.read_error = exc
            log_fcc_sync(
                self.session,
                direction="inbound",
                action="error",
                error_message=exc.reden,
            )
            return 0
        return await self._import_projects(projects, await fcc_stand(self.session))

    async def bevestig_jaar(self, jaar: int, door: str | None = None) -> int:
        """Say which year the amounts in FCC are about, and take them over.

        With the new year every project that goes on gets its opdracht for that
        year. With the year we already had, the amounts are taken over once
        more; after that they wait again.
        """
        await self._lock()
        stand = await fcc_stand(self.session)
        if not stand.wacht:
            raise ValueError("Het begrotingsjaar van FCC is al bevestigd")
        if not stand.jaar <= jaar <= stand.huidig_jaar:
            raise ValueError(
                f"Kies een jaar van {stand.jaar} tot en met {stand.huidig_jaar}"
            )
        # First FCC, then the year: without its amounts there is nothing to book.
        projects = await self.fetch_projects()
        if jaar != stand.jaar:
            await zet_fcc_jaar(self.session, jaar, door)
        return await self._import_projects(
            projects, FccStand(jaar=jaar, huidig_jaar=jaar)
        )

    async def aansluiting(self) -> FccAansluiting:
        """Compare FCC with our opdrachten of the confirmed year, per project."""
        stand = await fcc_stand(self.session)
        projecten = {
            str(p["Portfolio_itemKey"]): p
            for p in await self.fetch_projects()
            if p.get("Portfolio_itemKey")
        }
        rijen = await self.session.execute(
            select(Opdracht)
            .where(Opdracht.fcc_id.is_not(None), Opdracht.begrotingsjaar == stand.jaar)
            .order_by(Opdracht.titel)
        )
        opdrachten = {o.fcc_id: o for o in rijen.scalars()}

        def nullen(bedragen: dict) -> FccBedragen:
            return FccBedragen(**{k: v or 0 for k, v in bedragen.items()})

        ons, fcc = FccBedragen(), FccBedragen()
        gedeeld_ons = gedeeld_fcc = 0
        verschillen = []
        for fcc_id in [*opdrachten, *(k for k in projecten if k not in opdrachten)]:
            opdracht, project = opdrachten.get(fcc_id), projecten.get(fcc_id)
            hier = nullen(self._bedragen_van(opdracht) if opdracht else {})
            try:
                daar = nullen(fcc_bedragen(project) if project else {})
            except ValueError:
                # The import skips and reports such a project. It must not hide
                # all the others here, nor count as an amount.
                daar = None
            for veld in FCC_BEDRAG_VELDEN:
                setattr(ons, veld, getattr(ons, veld) + getattr(hier, veld))
                if daar is not None:
                    setattr(fcc, veld, getattr(fcc, veld) + getattr(daar, veld))
            if opdracht and project and daar is not None:
                gedeeld_ons += hier.gerealiseerd
                gedeeld_fcc += daar.gerealiseerd
            if hier == daar:
                continue
            if daar is None:
                reden = FccVerschilReden.onleesbaar
            elif project is None:
                reden = FccVerschilReden.niet_in_fcc
            elif opdracht is None:
                reden = FccVerschilReden.niet_hier
            elif opdracht.sync_status == SyncStatus.conflict:
                reden = FccVerschilReden.conflict
            elif daar == nullen(fcc_bedragen(opdracht.fcc_raw_data or {})):
                reden = FccVerschilReden.eigen_bedrag
            else:
                reden = FccVerschilReden.niet_overgenomen
            verschillen.append(
                FccVerschil(
                    opdracht_id=opdracht.id if opdracht else None,
                    fcc_id=fcc_id,
                    titel=opdracht.titel
                    if opdracht
                    else unescape_html(project.get("Naam") or fcc_id),
                    reden=reden,
                    ons=hier,
                    fcc=daar or FccBedragen(),
                )
            )
        return FccAansluiting(
            fcc_jaar=stand.jaar,
            huidig_jaar=stand.huidig_jaar,
            wacht=stand.wacht,
            ons=ons,
            fcc=fcc,
            projecten=len(projecten),
            lijkt_omgezet=gedeeld_fcc < gedeeld_ons,
            verschillen=verschillen,
        )

    async def _import_projects(self, projects: list[dict], stand: FccStand) -> int:
        # FCC leaves out empty fields. A field that no project has is not empty
        # everywhere but gone or renamed, and must not wipe our amounts.
        ontbreekt = {
            veld
            for veld, sleutel in FCC_BEDRAG_VELDEN.items()
            if projects and not any(sleutel in p for p in projects)
        }
        if ontbreekt:
            log_fcc_sync(
                self.session,
                direction="inbound",
                action="error",
                details={"velden": sorted(ontbreekt)},
                error_message="FCC geeft voor geen enkel project deze bedragen",
            )
        entity_name = await self._entity_name()
        count = 0
        for data in projects:
            fcc_id = str(data.get("Portfolio_itemKey") or "")
            try:
                # A project that fails must not take the others with it.
                async with self.session.begin_nested():
                    if await self._process_project(data, entity_name, stand, ontbreekt):
                        count += 1
            except Exception as exc:
                logger.exception("Error processing FCC project %s", fcc_id)
                await self._report_failure(fcc_id, exc)
        await self.session.flush()
        logger.info("FCC import: %d projects imported/updated", count)
        return count

    async def _report_failure(self, fcc_id: str, exc: Exception) -> None:
        opdracht_id = None
        if fcc_id:
            opdracht = await self.session.scalar(
                select(Opdracht)
                .where(Opdracht.fcc_id == fcc_id)
                .order_by(Opdracht.begrotingsjaar.desc())
                .limit(1)
            )
            if opdracht:
                opdracht_id = opdracht.id
                if opdracht.sync_status == SyncStatus.synced:
                    opdracht.sync_status = SyncStatus.error
        log_fcc_sync(
            self.session,
            opdracht_id=opdracht_id,
            direction="inbound",
            action="error",
            details={"fcc_id": fcc_id or "unknown"},
            error_message=str(exc)
            if isinstance(exc, ValueError)
            else f"Import failed for {fcc_id or 'unknown'}",
        )

    async def _process_project(
        self,
        data: dict,
        entity_type: str,
        stand: FccStand,
        ontbreekt: set[str] = frozenset(),
    ) -> bool:
        """Process a single FCC project. Returns True if created or updated."""
        fcc_id = str(data.get("Portfolio_itemKey") or "")
        if not fcc_id:
            return False

        # One opdracht per begrotingsjaar, the last year at the end
        stmt = (
            select(Opdracht)
            .where(Opdracht.fcc_id == fcc_id)
            .order_by(Opdracht.begrotingsjaar)
        )
        jaren = list((await self.session.execute(stmt)).scalars().all())

        if not jaren:
            await self._create(data, entity_type, stand)
            return True

        existing = next((o for o in jaren if o.begrotingsjaar == stand.jaar), None)
        if existing is None and not stand.wacht:
            bron = self._start_from(jaren, data, stand.jaar)
            if bron is not None:
                await self._start_new_year(bron, data, stand.jaar)
                return True
        if existing is None or stand.wacht:
            existing = jaren[-1]

        # Amounts only go to the opdracht of their own year.
        eigen_jaar = existing.begrotingsjaar == stand.jaar and not stand.wacht
        afblijven = set(ontbreekt) if eigen_jaar else set(FCC_BEDRAG_VELDEN)
        nieuw = met_bedragen_van(data, existing.fcc_raw_data, afblijven)
        fcc_modified = self.parse_fcc_date(data)
        if not self._is_changed(existing, nieuw, fcc_modified):
            return False

        if existing.sync_status in (SyncStatus.conflict, SyncStatus.pending_push):
            # Not ours to settle. Keep what FCC says now, so that whoever
            # chooses sees the latest amounts.
            if existing.sync_status == SyncStatus.pending_push:
                existing.sync_status = SyncStatus.conflict
                log_fcc_sync(
                    self.session,
                    opdracht_id=existing.id,
                    direction="inbound",
                    action="conflict",
                    details={
                        "fcc_id": fcc_id,
                        "reason": "Local pending_push conflicts with FCC update",
                    },
                )
            existing.fcc_raw_data = nieuw
            existing.fcc_modified_at = fcc_modified
            await self.session.flush()
            return True

        oud = self._bedragen_van(existing)
        botsing = self._merge_bedragen(existing, nieuw, afblijven)
        self._apply_fcc_data(existing, data)
        await self._resolve_opdrachtnemer(existing, data)
        existing.fcc_modified_at = fcc_modified
        existing.last_synced_at = datetime.now(UTC)
        existing.sync_status = SyncStatus.conflict if botsing else SyncStatus.synced
        existing.fcc_raw_data = nieuw

        details: dict = {"fcc_id": fcc_id, "begrotingsjaar": existing.begrotingsjaar}
        if wijzigingen := bedrag_wijzigingen(oud, self._bedragen_van(existing)):
            details["wijzigingen"] = wijzigingen
        if botsing:
            details["reason"] = "Amount changed here and in FCC"
            details["velden"] = botsing
        log_fcc_sync(
            self.session,
            opdracht_id=existing.id,
            direction="inbound",
            action="conflict" if botsing else "updated",
            details=details,
        )
        await self.session.flush()
        return True

    @staticmethod
    def _is_changed(
        opdracht: Opdracht, nieuw: dict, fcc_modified: datetime | None
    ) -> bool:
        """Whether FCC has something we did not take over yet.

        FCC gives a day, not a time, so on that day the content decides.
        """

        def inhoud(data: dict) -> dict:
            return {k: v for k, v in data.items() if not k.startswith("@")}

        if fcc_modified and opdracht.fcc_modified_at:
            verschil = fcc_modified.date() - opdracht.fcc_modified_at.date()
            if verschil.days < 0:
                return False
            if verschil.days == 0 and opdracht.fcc_raw_data is None:
                return False
        return opdracht.fcc_raw_data is None or inhoud(nieuw) != inhoud(
            opdracht.fcc_raw_data
        )

    @staticmethod
    def _bedragen_van(opdracht: Opdracht) -> dict:
        return {veld: getattr(opdracht, veld) for veld in FCC_BEDRAG_VELDEN}

    @staticmethod
    def _neem_bedragen_over(opdracht: Opdracht, data: dict) -> None:
        for veld, bedrag in fcc_bedragen(data).items():
            setattr(opdracht, veld, bedrag)

    @staticmethod
    def _merge_bedragen(
        opdracht: Opdracht, nieuw: dict, afblijven: set[str]
    ) -> list[str]:
        """Take over amounts nobody changed here. Returns the fields that clash."""
        fcc = fcc_bedragen(nieuw)
        # Without an earlier version there is no sign of a change on our side.
        basis = (
            fcc_bedragen(opdracht.fcc_raw_data)
            if opdracht.fcc_raw_data is not None
            else FccImportService._bedragen_van(opdracht)
        )
        botsing = []
        for veld in FCC_BEDRAG_VELDEN:
            if veld in afblijven:
                continue
            waarde, botst = voeg_samen(getattr(opdracht, veld), basis[veld], fcc[veld])
            setattr(opdracht, veld, waarde)
            if botst:
                botsing.append(veld)
        return botsing

    async def _create(self, data: dict, entity_type: str, stand: FccStand) -> None:
        """A project we did not know yet.

        While the year is unconfirmed it starts without amounts.
        """
        afblijven = set(FCC_BEDRAG_VELDEN) if stand.wacht else set()
        fcc_id = str(data["Portfolio_itemKey"])
        opdracht = Opdracht(
            type="opdracht",
            titel=data.get("Naam") or f"FCC-{fcc_id}",
            beschrijving=data.get("Omschrijving"),
            begrotingsjaar=stand.huidig_jaar if stand.wacht else stand.jaar,
            fcc_id=fcc_id,
            fcc_entity_type=entity_type,
            sync_status=SyncStatus.synced,
            sync_direction=SyncDirection.inbound,
            fcc_raw_data=met_bedragen_van(data, None, afblijven),
            fcc_modified_at=self.parse_fcc_date(data),
            last_synced_at=datetime.now(UTC),
            status="actief",
        )
        self._neem_bedragen_over(opdracht, opdracht.fcc_raw_data)
        self._apply_fcc_data(opdracht, data)
        self.session.add(opdracht)
        await self.session.flush()
        await self._resolve_opdrachtnemer(opdracht, data)
        await self.session.flush()

        log_fcc_sync(
            self.session,
            opdracht_id=opdracht.id,
            direction="inbound",
            action="created",
            details={
                "fcc_id": fcc_id,
                "titel": opdracht.titel,
                "begrotingsjaar": opdracht.begrotingsjaar,
                "wijzigingen": bedrag_wijzigingen({}, self._bedragen_van(opdracht)),
            },
        )

    @staticmethod
    def _start_from(jaren: list[Opdracht], data: dict, jaar: int) -> Opdracht | None:
        """The opdracht to make the one of ``jaar`` from, None to make none.

        A project that ended, here or in FCC, gets no other year, unless it has
        money in it: an amount always needs a place.
        """
        geld = heeft_geld(data)
        eerdere = [o for o in jaren if o.begrotingsjaar < jaar]
        if eerdere:
            vorige = eerdere[-1]
            einde = str(data.get("Einddatum_gepland_") or "")[:4]
            loopt = vorige.status in ("concept", "actief") and (
                not einde.isdigit() or int(einde) >= jaar
            )
            return vorige if geld or loopt else None
        # Came in after New Year while FCC was still in the year before. If the
        # later one holds amounts, someone moved it: leave that alone.
        later = jaren[0]
        leeg = later.budget is None and later.gerealiseerd is None
        return later if geld and leeg else None

    async def _start_new_year(
        self,
        vorige: Opdracht,
        data: dict,
        jaar: int,
    ) -> Opdracht:
        """Make the opdracht for a new year, next to that of the year before.

        The new one takes over what people filled in here: instrument,
        opdrachtgever, verantwoordelijke, koppelingen and roles. The previous
        one keeps its amounts and no longer follows FCC.
        """
        opdracht = Opdracht(
            type=vorige.type,
            titel=vorige.titel,
            beschrijving=vorige.beschrijving,
            begrotingsjaar=jaar,
            kostensoort=vorige.kostensoort,
            instrument_id=vorige.instrument_id,
            opdrachtgever_id=vorige.opdrachtgever_id,
            verantwoordelijke_id=vorige.verantwoordelijke_id,
            subsidieregeling=vorige.subsidieregeling,
            referentie=vorige.referentie,
            startdatum=vorige.startdatum,
            einddatum=vorige.einddatum,
            status="geannuleerd" if vorige.status == "geannuleerd" else "actief",
            fcc_id=vorige.fcc_id,
            fcc_entity_type=vorige.fcc_entity_type,
            sync_status=SyncStatus.synced,
            sync_direction=vorige.sync_direction,
            fcc_raw_data=data,
            fcc_modified_at=self.parse_fcc_date(data),
            last_synced_at=datetime.now(UTC),
        )
        self._neem_bedragen_over(opdracht, data)
        self._apply_fcc_data(opdracht, data)
        self.session.add(opdracht)
        # A change still waiting for FCC has nowhere to go now: FCC no longer
        # has fields for that year. A conflict stays until someone chooses.
        if vorige.begrotingsjaar < jaar and vorige.sync_status in (
            SyncStatus.pending_push,
            SyncStatus.error,
        ):
            if vorige.sync_status == SyncStatus.pending_push:
                log_fcc_sync(
                    self.session,
                    opdracht_id=vorige.id,
                    direction="outbound",
                    action="skipped",
                    details={
                        "fcc_id": vorige.fcc_id,
                        "reason": "FCC moved on to another year before the push",
                    },
                )
            vorige.sync_status = SyncStatus.synced
        await self.session.flush()
        await self._resolve_opdrachtnemer(opdracht, data)

        koppelingen = await self.session.execute(
            select(OpdrachtNode).where(OpdrachtNode.opdracht_id == vorige.id)
        )
        for koppeling in koppelingen.scalars().all():
            self.session.add(
                OpdrachtNode(
                    opdracht_id=opdracht.id,
                    node_id=koppeling.node_id,
                    relatie_type=koppeling.relatie_type,
                )
            )
        rollen = await self.session.execute(
            select(ResourcePermission).where(
                ResourcePermission.resource_type == "opdracht",
                ResourcePermission.resource_id == vorige.id,
            )
        )
        for rol in rollen.scalars().all():
            self.session.add(
                ResourcePermission(
                    resource_type="opdracht",
                    resource_id=opdracht.id,
                    person_id=rol.person_id,
                    organisatie_eenheid_id=rol.organisatie_eenheid_id,
                    rol=rol.rol,
                    source=rol.source,
                    ai_confidence=rol.ai_confidence,
                    ai_reason=rol.ai_reason,
                )
            )

        log_fcc_sync(
            self.session,
            opdracht_id=opdracht.id,
            direction="inbound",
            action="created",
            details={
                "fcc_id": opdracht.fcc_id,
                "titel": opdracht.titel,
                "begrotingsjaar": jaar,
                "vorige_opdracht_id": str(vorige.id),
                "wijzigingen": bedrag_wijzigingen({}, self._bedragen_van(opdracht)),
            },
        )
        await self.session.flush()
        return opdracht

    def _apply_fcc_data(self, opdracht: Opdracht, data: dict) -> None:
        """Map FCC Portfolio_item fields to Opdracht fields, except the amounts."""
        from datetime import date

        if naam := data.get("Naam"):
            opdracht.titel = unescape_html(naam)
        if desc := data.get("Omschrijving"):
            opdracht.beschrijving = unescape_html(desc)
        if start := data.get("Startdatum_gepland_"):
            try:
                opdracht.startdatum = date.fromisoformat(str(start)[:10])
            except (ValueError, AttributeError):
                pass
        if end := data.get("Einddatum_gepland_"):
            try:
                opdracht.einddatum = date.fromisoformat(str(end)[:10])
            except (ValueError, AttributeError):
                pass
        if ref := data.get("Project_Nummer"):
            opdracht.referentie = ref

        # FCC metadata fields — assign unconditionally so cleared FCC values
        # propagate (empty string becomes None).
        opdracht.fcc_funnelfase = data.get("Funnelfase") or None
        opdracht.fcc_afdeling = data.get("Afdeling_PDD") or None
        opdracht.fcc_portfolio = data.get("Portfolio") or None
        opdracht.fcc_labels = data.get("Labels") or None

    async def _resolve_opdrachtnemer(self, opdracht: Opdracht, data: dict) -> None:
        """Link Uitvoeringsorganisatie to opdrachtnemer via OrganisatieEenheid.

        Strategie:
          1. Probeer match op afkorting (case-insensitive). FCC-data is
             afkorting-zwaar ('RvIG', 'RDW', 'DPC').
          2. Probeer match op naam (case-insensitive).
          3. Geen match? Maak nieuwe OrganisatieEenheid aan onder synthetische
             groep 'Marktpartijen en overige' met bron='fcc_import'.
        """
        from sqlalchemy import select as _select

        from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid

        uitvoering = unescape_html((data.get("Uitvoeringsorganisatie") or "").strip())
        if not uitvoering:
            opdracht.opdrachtnemer_eenheid_id = None
            return

        # 1. Match op afkorting
        eenheid = (
            (
                await self.session.execute(
                    _select(OrganisatieEenheid)
                    .where(
                        OrganisatieEenheid.afkorting.ilike(uitvoering),
                        OrganisatieEenheid.geldig_tot.is_(None),
                    )
                    .limit(1)
                )
            )
            .scalars()
            .first()
        )

        # 2. Match op naam
        if eenheid is None:
            eenheid = (
                (
                    await self.session.execute(
                        _select(OrganisatieEenheid)
                        .where(
                            OrganisatieEenheid.naam.ilike(uitvoering),
                            OrganisatieEenheid.geldig_tot.is_(None),
                        )
                        .limit(1)
                    )
                )
                .scalars()
                .first()
            )

        # 3. Nieuwe rij onder Marktpartijen en overige
        if eenheid is None:
            parent = (
                (
                    await self.session.execute(
                        _select(OrganisatieEenheid).where(
                            OrganisatieEenheid.bron == "synthetisch",
                            OrganisatieEenheid.naam == "Marktpartijen en overige",
                        )
                    )
                )
                .scalars()
                .first()
            )
            eenheid = OrganisatieEenheid(
                naam=uitvoering,
                type="overig",
                bron="fcc_import",
                parent_id=parent.id if parent else None,
            )
            self.session.add(eenheid)
            await self.session.flush()

        opdracht.opdrachtnemer_eenheid_id = eenheid.id

    async def pull_single(self, opdracht_id: UUID) -> bool:
        """Take FCC's version of one opdracht (for conflict resolution).

        For another year than FCC is in now, that is what FCC said when it was:
        its present amounts belong to another opdracht.
        """
        stmt = (
            select(Opdracht)
            .where(Opdracht.id == opdracht_id)
            .options(selectinload(Opdracht.node_koppelingen))
        )
        opdracht = (await self.session.execute(stmt)).scalar_one_or_none()
        if not opdracht or not opdracht.fcc_id:
            return False

        await self._lock()
        stand = await fcc_stand(self.session)
        eigen_jaar = opdracht.begrotingsjaar == stand.jaar and not stand.wacht
        oud = self._bedragen_van(opdracht)

        if not await is_superseded(self.session, opdracht):
            client = await self.get_client()
            if client is None:
                return False
            async with client:
                data = await client.get_entity(
                    await self._entity_name(), opdracht.fcc_id
                )
            if data is None:
                return False
            if not eigen_jaar:
                data = met_bedragen_van(
                    data, opdracht.fcc_raw_data, set(FCC_BEDRAG_VELDEN)
                )
            self._apply_fcc_data(opdracht, data)
            await self._resolve_opdrachtnemer(opdracht, data)
            opdracht.fcc_modified_at = self.parse_fcc_date(data)
            if eigen_jaar or opdracht.fcc_raw_data is not None:
                opdracht.fcc_raw_data = data

        if opdracht.fcc_raw_data is not None:
            self._neem_bedragen_over(opdracht, opdracht.fcc_raw_data)
        opdracht.last_synced_at = datetime.now(UTC)
        opdracht.sync_status = SyncStatus.synced
        self._log_resolved(opdracht, "use_theirs", oud)
        await self.session.flush()
        return True

    async def keep_ours(self, opdracht: Opdracht) -> None:
        """Settle a conflict in favour of our amounts, without writing to FCC.

        The next import only takes over an amount if FCC changes it again.
        """
        opdracht.sync_status = SyncStatus.synced
        self._log_resolved(opdracht, "use_ours", self._bedragen_van(opdracht))
        await self.session.flush()

    def _log_resolved(self, opdracht: Opdracht, keuze: str, oud: dict) -> None:
        log_fcc_sync(
            self.session,
            opdracht_id=opdracht.id,
            direction="inbound",
            action="updated",
            details={
                "fcc_id": opdracht.fcc_id,
                "begrotingsjaar": opdracht.begrotingsjaar,
                "conflict_resolved": keuze,
                "wijzigingen": bedrag_wijzigingen(oud, self._bedragen_van(opdracht)),
            },
        )

    @staticmethod
    def parse_fcc_date(data: dict) -> datetime | None:
        """Parse Laatst_gewijzigd_op (Edm.Date) into a timezone-aware datetime."""
        raw = data.get("Laatst_gewijzigd_op")
        if not raw:
            return None
        try:
            from datetime import date as date_type

            d = date_type.fromisoformat(str(raw)[:10])
            return datetime(d.year, d.month, d.day, tzinfo=UTC)
        except (ValueError, AttributeError):
            return None
