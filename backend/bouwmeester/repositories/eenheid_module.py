"""Repository for eenheid module toggles with hierarchy inheritance.

Off on an eenheid is off for everything below it. A module in
``DEFAULT_OFF_MODULES`` is also off where nobody turned it on, on the eenheid
itself or above it.
"""

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.eenheid_module import EenheidModule
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.repositories.org_tree import get_ancestor_chains
from bouwmeester.schema.eenheid_module import DEFAULT_OFF_MODULES, VALID_MODULES

Toggles = dict[UUID, dict[str, bool]]


def _resolve(
    module: str, eenheid_id: UUID, ancestors: list[UUID], toggles: Toggles
) -> tuple[bool, UUID | None]:
    """Is the module on, and which eenheid above decides that (if any)?

    *ancestors* is ordered closest first.
    """
    own = toggles.get(eenheid_id, {}).get(module)
    above = {a: toggles.get(a, {}).get(module) for a in ancestors}
    off_above = next((a for a in ancestors if above[a] is False), None)
    if off_above is not None:
        return False, off_above
    if own is not None:
        return own, None
    if module not in DEFAULT_OFF_MODULES:
        return True, None
    on_above = next((a for a in ancestors if above[a]), None)
    return on_above is not None, on_above


class EenheidModuleRepository:
    def __init__(self, db: AsyncSession):
        self.session = db

    async def _toggles(self, eenheid_ids: set[UUID]) -> Toggles:
        """What was set on these eenheden themselves."""
        stmt = select(
            EenheidModule.organisatie_eenheid_id,
            EenheidModule.module,
            EenheidModule.enabled,
        ).where(EenheidModule.organisatie_eenheid_id.in_(eenheid_ids))
        toggles: Toggles = {}
        for eid, module, enabled in (await self.session.execute(stmt)).all():
            toggles.setdefault(eid, {})[module] = enabled
        return toggles

    async def get_all_disabled_modules_bulk(
        self, eenheid_ids: list[UUID]
    ) -> dict[UUID, set[str]]:
        """For multiple eenheden, return disabled module sets (with ancestors).

        Two queries: the ancestor walk, then all toggles.
        """
        if not eenheid_ids:
            return {}
        chains = await get_ancestor_chains(self.session, eenheid_ids)
        toggles = await self._toggles(set(eenheid_ids).union(*chains.values()))
        return {
            eid: {m for m in VALID_MODULES if not _resolve(m, eid, chain, toggles)[0]}
            for eid, chain in chains.items()
        }

    async def change(self, eenheid_id: UUID, module: str, enabled: bool) -> None:
        """Turn a module on or off, storing a row only where it says something.

        Without its own row an eenheid follows the one above it, or the default.
        """
        await self.delete_module(eenheid_id, module)
        chains = await get_ancestor_chains(self.session, [eenheid_id])
        chain = chains[eenheid_id]
        toggles = await self._toggles({eenheid_id, *chain})
        now, decided_by = _resolve(module, eenheid_id, chain, toggles)
        if now == enabled:
            return
        if enabled and decided_by is not None:
            # Turned off above: that stands, also after this.
            return
        await self.set_module(eenheid_id, module, enabled)

    async def list_for_eenheid(self, eenheid_id: UUID) -> list[EenheidModule]:
        """List own module toggles (not inherited) for an eenheid."""
        stmt = select(EenheidModule).where(
            EenheidModule.organisatie_eenheid_id == eenheid_id
        )
        result = await self.session.execute(stmt)
        return list(result.scalars().all())

    async def set_module(
        self, eenheid_id: UUID, module: str, enabled: bool
    ) -> EenheidModule:
        """Set a module toggle for an eenheid (upsert)."""
        if module not in VALID_MODULES:
            msg = f"Invalid module '{module}'"
            raise ValueError(msg)

        stmt = select(EenheidModule).where(
            EenheidModule.organisatie_eenheid_id == eenheid_id,
            EenheidModule.module == module,
        )
        result = await self.session.execute(stmt)
        existing = result.scalar_one_or_none()

        if existing:
            existing.enabled = enabled
            await self.session.flush()
            return existing

        row = EenheidModule(
            organisatie_eenheid_id=eenheid_id,
            module=module,
            enabled=enabled,
        )
        self.session.add(row)
        await self.session.flush()
        return row

    async def delete_module(self, eenheid_id: UUID, module: str) -> bool:
        """Delete a module override, reverting to what is above it or the default."""
        stmt = select(EenheidModule).where(
            EenheidModule.organisatie_eenheid_id == eenheid_id,
            EenheidModule.module == module,
        )
        result = await self.session.execute(stmt)
        row = result.scalar_one_or_none()
        if row is None:
            return False
        await self.session.delete(row)
        await self.session.flush()
        return True

    async def get_full_config(self, eenheid_id: UUID) -> list[dict]:
        """Every module for an eenheid, with the eenheid above that decides it."""
        chains = await get_ancestor_chains(self.session, [eenheid_id])
        chain = chains[eenheid_id]
        toggles = await self._toggles({eenheid_id, *chain})

        namen: dict[UUID, str] = {}
        if chain:
            stmt = select(OrganisatieEenheid.id, OrganisatieEenheid.naam).where(
                OrganisatieEenheid.id.in_(chain)
            )
            namen = {eid: naam for eid, naam in (await self.session.execute(stmt))}

        configs = []
        for module in sorted(VALID_MODULES):
            enabled, source = _resolve(module, eenheid_id, chain, toggles)
            configs.append(
                {
                    "module": module,
                    "enabled": enabled,
                    "inherited_from": str(source) if source else None,
                    "inherited_from_naam": namen.get(source, "") if source else None,
                }
            )
        return configs
