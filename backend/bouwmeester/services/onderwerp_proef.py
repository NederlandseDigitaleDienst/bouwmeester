"""A trial: the model chooses our own subjects for a Kamerstuk, with the sentence.

Tags decide now what comes in, and a tag says little: one about "cloud" also
fits a motion about petrol prices that names a data centre. Here the model gets
the subjects of Beleid and has to quote the sentence that shows why a stuk is
about one of them. A sentence that is not in the stuk does not count.

The outcome is only kept (``StukOnderwerp``) and read by a super admin. What
comes in, the lists of the teams and the messages in Mattermost do not use it.
Off until an admin sets ``ONDERWERP_PROEF_ENABLED``.
"""

import logging
import re
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

from sqlalchemy import exists, select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.database import async_session
from bouwmeester.models.app_config import AppConfig
from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.parlementair_item import ParlementairItem
from bouwmeester.models.parlementair_treffer import ParlementairTreffer
from bouwmeester.models.stuk_onderwerp import StukOnderwerp
from bouwmeester.schema.initiatief_beleid import (
    OnderwerpProef,
    ProefOnderwerp,
    ProefStuk,
)
from bouwmeester.services.llm import DataSensitivity, get_llm_service_for
from bouwmeester.services.llm.base import BaseLLMService
from bouwmeester.services.parlementair_import_service import _open_subject

logger = logging.getLogger(__name__)

SETTING = "ONDERWERP_PROEF_ENABLED"
# What a stuk can be about. An effect says almost the same as its doel, and a
# bron is a document itself.
SOORTEN = (
    "probleem",
    "doel",
    "beleidsoptie",
    "beleidskader",
    "maatregel",
    "instrument",
)
STUKKEN = ("motie", "kamervraag", "toezegging", "tkconv_document")
PERIODE = timedelta(days=30)
PER_RONDE = 10
MAX_ONDERWERPEN = 3
# Shorter than this is a word or a name, not a reason.
_MIN_ZIN = 25
_MAX_POGINGEN = 3
# Stukken the model failed on, so that one does not hold up the rest.
_mislukt: Counter[UUID] = Counter()


@dataclass(frozen=True)
class Onderwerp:
    id: UUID
    titel: str
    soort: str
    uitleg: str


def _kaal(tekst: str) -> str:
    """Only letters and digits: a PDF breaks lines and words as it likes."""
    return re.sub(r"[\W_]+", "", tekst).casefold()


def gekozen(antwoord: object, onderwerpen: list[Onderwerp], tekst: str) -> dict:
    """The subjects in the answer that hold, each with its sentence."""
    gevonden: dict[UUID, str] = {}
    keuzes = antwoord.get("onderwerpen") if isinstance(antwoord, dict) else None
    if not isinstance(keuzes, list):
        raise ValueError("geen lijst met onderwerpen in het antwoord")
    in_stuk = _kaal(tekst)
    for keuze in keuzes:
        if not isinstance(keuze, dict):
            continue
        nummer, zin = keuze.get("nummer"), str(keuze.get("zin") or "").strip()
        if not isinstance(nummer, int) or not 1 <= nummer <= len(onderwerpen):
            continue
        if len(zin) < _MIN_ZIN or _kaal(zin) not in in_stuk:
            continue
        gevonden.setdefault(onderwerpen[nummer - 1].id, zin)
    return dict(list(gevonden.items())[:MAX_ONDERWERPEN])


async def staat_aan(db: AsyncSession) -> bool:
    waarde = await db.scalar(select(AppConfig.value).where(AppConfig.key == SETTING))
    return (waarde or "").strip().lower() in ("true", "1")


async def onderwerpen_van_beleid(db: AsyncSession) -> list[Onderwerp]:
    rijen = await db.execute(
        select(
            CorpusNode.id,
            CorpusNode.title,
            CorpusNode.node_type,
            CorpusNode.description,
        )
        .where(CorpusNode.node_type.in_(SOORTEN), _open_subject())
        .order_by(CorpusNode.node_type, CorpusNode.title)
    )
    return [Onderwerp(r.id, r.title, r.node_type, r.description or "") for r in rijen]


async def _beoordeel(
    db: AsyncSession,
    llm: BaseLLMService,
    stuk: ParlementairItem,
    onderwerpen: list[Onderwerp],
) -> None:
    tekst = "\n".join(t for t in (stuk.titel, stuk.onderwerp, stuk.document_tekst) if t)
    antwoord = await llm.choose_subjects(
        titel=stuk.titel,
        onderwerp=stuk.onderwerp,
        document_tekst=stuk.document_tekst,
        onderwerpen=[(o.titel, o.soort, o.uitleg) for o in onderwerpen],
        soort=stuk.type,
    )
    keuze = gekozen(antwoord, onderwerpen, tekst) or {None: None}
    db.add_all(
        StukOnderwerp(parlementair_item_id=stuk.id, node_id=node_id, zin=zin)
        for node_id, zin in keuze.items()
    )


async def uitkomst(db: AsyncSession) -> OnderwerpProef:
    """Every stuk of the trial, with what the model chose and what happens now."""
    rijen = await db.execute(
        select(
            StukOnderwerp.parlementair_item_id,
            StukOnderwerp.zin,
            CorpusNode.id,
            CorpusNode.title,
            CorpusNode.node_type,
        )
        .outerjoin(CorpusNode, CorpusNode.id == StukOnderwerp.node_id)
        .order_by(CorpusNode.title)
    )
    gekozen_bij: dict[UUID, list[ProefOnderwerp]] = defaultdict(list)
    for stuk_id, zin, node_id, titel, soort in rijen:
        bij = gekozen_bij[stuk_id]
        if node_id:
            bij.append(
                ProefOnderwerp(id=node_id, titel=titel, node_type=soort, zin=zin or "")
            )
    stukken = await db.execute(
        select(
            ParlementairItem.id,
            ParlementairItem.type,
            ParlementairItem.onderwerp,
            ParlementairItem.datum,
            ParlementairItem.status,
        )
        .where(ParlementairItem.id.in_(gekozen_bij))
        .order_by(ParlementairItem.datum.desc().nulls_last(), ParlementairItem.id)
    )
    op_zoekterm = set(
        await db.scalars(select(ParlementairTreffer.parlementair_item_id))
    )
    return OnderwerpProef(
        aan=await staat_aan(db),
        bekeken=len(gekozen_bij),
        met_onderwerp=sum(bool(v) for v in gekozen_bij.values()),
        stukken=[
            ProefStuk(
                id=s.id,
                type=s.type,
                titel=s.onderwerp,
                datum=s.datum,
                status=s.status,
                op_zoekterm=s.id in op_zoekterm,
                onderwerpen=gekozen_bij[s.id],
            )
            for s in stukken
        ],
    )


async def ronde() -> int | None:
    """Look at the next few stukken; None when the trial is off."""
    async with async_session() as db:
        if not await staat_aan(db):
            return None
        return await draai(db)


async def draai(db: AsyncSession) -> int:
    # Titles and descriptions of subjects are internal.
    llm = await get_llm_service_for(DataSensitivity.INTERNAL, db)
    onderwerpen = await onderwerpen_van_beleid(db)
    if llm is None or not onderwerpen:
        return 0
    opgegeven = [i for i, n in _mislukt.items() if n >= _MAX_POGINGEN]
    ids = await db.scalars(
        select(ParlementairItem.id)
        .where(
            ParlementairItem.type.in_(STUKKEN),
            ParlementairItem.created_at > datetime.now(UTC) - PERIODE,
            ParlementairItem.id.not_in(opgegeven),
            ~exists().where(StukOnderwerp.parlementair_item_id == ParlementairItem.id),
        )
        .order_by(ParlementairItem.created_at.desc())
        .limit(PER_RONDE)
    )
    gedaan = 0
    for stuk_id in list(ids):
        stuk = await db.get(ParlementairItem, stuk_id)
        if stuk is None:
            continue
        try:
            await _beoordeel(db, llm, stuk, onderwerpen)
            await db.commit()
            gedaan += 1
        except Exception as exc:
            await db.rollback()
            _mislukt[stuk_id] += 1
            # Not the answer itself, only what kind of trouble.
            logger.warning(
                "Onderwerpen kiezen voor een stuk mislukte: %s", type(exc).__name__
            )
    return gedaan
