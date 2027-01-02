"""The text in files that people post in Mattermost.

A screenshot of a mail, a PDF or the mail itself often is the whole message.
Images go to VLAM only: they hold names and contact details, so there is no
other model to fall back on.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import TYPE_CHECKING

from openai import APIError, APIStatusError
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.core.storage import MAX_UPLOAD_SIZE
from bouwmeester.services.document_extract import (
    EML_CONTENT_TYPE,
    IMAGE_CONTENT_TYPES,
    MSG_CONTENT_TYPE,
    extract_text_from_bytes,
)

if TYPE_CHECKING:
    from bouwmeester.services.llm.vlam_service import VlamLLMService
    from bouwmeester.services.mattermost_service import MattermostService

logger = logging.getLogger(__name__)

#: Files read per message. More than this is a batch of documents, no mail.
MAX_FILES = 3
#: Per file, so that one long document leaves room for the message itself.
MAX_CHARS = 4000

_BY_EXTENSION = {"eml": EML_CONTENT_TYPE, "msg": MSG_CONTENT_TYPE}


@dataclass
class GelezenBestanden:
    text: str = ""
    #: VLAM or Mattermost did not answer: worth another try later.
    unreachable: bool = False
    #: A file we could get no text from: nobody knows what it says.
    missed: bool = False


def file_type(info: dict) -> str:
    """Mattermost goes by the extension and does not know the mail formats."""
    extension = (info.get("name") or "").rsplit(".", 1)[-1].lower()
    claimed = (info.get("mime_type") or "").split(";")[0].strip().lower()
    return _BY_EXTENSION.get(extension, claimed)


async def read_files(
    session: AsyncSession, llm: VlamLLMService, posts: list[dict]
) -> GelezenBestanden:
    """The text of the files under these messages, each with its name above it."""
    file_ids = [f for post in posts for f in post.get("file_ids") or []]
    return (await read_together(session, llm, [file_ids]))[0]


async def read_together(
    session: AsyncSession, llm: VlamLLMService, groups: list[list[str]]
) -> list[GelezenBestanden]:
    """Every group of files read at the same time; of each the first few."""
    from bouwmeester.services.mattermost_service import MattermostService

    groups = [file_ids[:MAX_FILES] for file_ids in groups]
    if not any(groups):
        return [GelezenBestanden() for _ in groups]
    service = MattermostService(session)
    try:
        # One at a time: the first call reads the settings from the database.
        infos = {f: await _info(service, f) for ids in groups for f in ids}
        read = dict(
            zip(
                infos,
                await asyncio.gather(
                    *(_read(service, llm, f, info) for f, info in infos.items())
                ),
                strict=True,
            )
        )
    finally:
        await service.close()
    return [
        GelezenBestanden(
            text="\n\n".join(read[f].text for f in ids if read[f].text),
            missed=any(read[f].missed for f in ids),
            unreachable=any(read[f].unreachable for f in ids),
        )
        for ids in groups
    ]


async def _info(service: MattermostService, file_id: str) -> dict | None:
    try:
        return await service.get_file_info(file_id)
    except Exception:
        logger.exception("Kon Mattermost-bestand %s niet vinden", file_id)
        return None


async def _read(
    service: MattermostService, llm: VlamLLMService, file_id: str, info: dict | None
) -> GelezenBestanden:
    missed = GelezenBestanden(missed=True)
    if not info:
        return missed
    try:
        content = await service.download_file(file_id, max_bytes=MAX_UPLOAD_SIZE)
        if not content:
            return missed
        kind = file_type(info)
        if kind in IMAGE_CONTENT_TYPES:
            text = await llm.read_image(content, kind)
        else:
            text = await asyncio.to_thread(
                extract_text_from_bytes, content, kind, MAX_CHARS
            )
    except APIStatusError as exc:
        # Refused, such as by a model without images: again is no use.
        missed.unreachable = exc.status_code >= 500 or exc.status_code == 429
        logger.warning("VLAM las %s niet: HTTP %s", file_id, exc.status_code)
        return missed
    except APIError:
        missed.unreachable = True
        logger.warning("VLAM was onbereikbaar voor bestand %s", file_id)
        return missed
    except Exception:
        logger.exception("Kon Mattermost-bestand %s niet lezen", file_id)
        return missed
    if not text:
        return missed
    return GelezenBestanden(text=f"[Bestand {info.get('name')}]\n{text[:MAX_CHARS]}")
