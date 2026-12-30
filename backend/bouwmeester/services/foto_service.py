"""Smoelenboek photos: processing, consent text and who may see which photo.

A photo is visible to its owner, and to someone who shares a circle with the
owner, provided that circle was named in the consent. A circle the owner
joined later is not covered until they consent again; a circle they left no
longer sees the photo. Everything else gets the same 404, so a refusal does
not reveal that a photo exists.
"""

from __future__ import annotations

import hashlib
import io
from uuid import UUID

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.kring import Kring
from bouwmeester.models.person_foto import PersonFoto
from bouwmeester.services.kring_service import KringIndex, kring_index

MAX_FOTO_BYTES = 5 * 1024 * 1024
# A 5 MB PNG can declare a huge canvas that only exists once decoded; the
# size check runs on the header, before anything is decoded.
MAX_FOTO_PIXELS = 40_000_000
FOTO_ZIJDE = 512
# MPO is a JPEG with extra images behind the first, which is how many phones
# save a photo; Pillow opens the first one.
TOEGESTANE_FORMATEN = {"JPEG", "MPO", "PNG", "WEBP"}


class FotoOngeldigError(ValueError):
    """The upload is not a usable photo; the message is shown to the user."""


def verwerk_foto(data: bytes) -> bytes:
    """Return a 512px square WebP of *data*, without EXIF or other metadata.

    Re-encoding is what strips the metadata: only pixels are written back.
    """
    if len(data) > MAX_FOTO_BYTES:
        raise FotoOngeldigError("De foto is groter dan 5 MB.")
    try:
        img = Image.open(io.BytesIO(data))
    except Image.DecompressionBombError as exc:
        # Pillow refuses a very large canvas before the check below.
        raise FotoOngeldigError("De foto heeft te veel pixels.") from exc
    except (UnidentifiedImageError, OSError) as exc:
        raise FotoOngeldigError(
            "Dit bestand is geen foto (JPEG, PNG of WebP)."
        ) from exc
    if img.format not in TOEGESTANE_FORMATEN:
        raise FotoOngeldigError("Gebruik een JPEG-, PNG- of WebP-bestand.")
    width, height = img.size
    if width * height > MAX_FOTO_PIXELS:
        raise FotoOngeldigError("De foto heeft te veel pixels.")
    try:
        img = ImageOps.exif_transpose(img)
        img = ImageOps.fit(
            img.convert("RGB"), (FOTO_ZIJDE, FOTO_ZIJDE), Image.Resampling.LANCZOS
        )
    except (OSError, ValueError, Image.DecompressionBombError) as exc:
        raise FotoOngeldigError("Deze foto kon niet worden gelezen.") from exc
    out = io.BytesIO()
    img.save(out, format="WEBP", quality=85, method=4)
    return out.getvalue()


def toestemmingstekst(kring_namen: list[str]) -> str:
    """The consent sentence, naming who will see the photo."""
    namen = sorted(kring_namen)
    if len(namen) > 1:
        wie = ", ".join(namen[:-1]) + " en " + namen[-1]
    else:
        wie = namen[0] if namen else ""
    return (
        f"Mijn foto is in Bouwmeester te zien voor collega's in {wie}. "
        "Verwijder ik de foto, dan is hij meteen weg."
    )


def toestemmingsversie(tekst: str) -> str:
    return hashlib.sha256(tekst.encode()).hexdigest()[:16]


async def kringen_voor_toestemming(
    db: AsyncSession, index: KringIndex, person_id: UUID
) -> list[Kring]:
    ids = index.kringen_van(person_id)
    if not ids:
        return []
    return list(
        (await db.execute(select(Kring).where(Kring.id.in_(ids)).order_by(Kring.naam)))
        .scalars()
        .all()
    )


def foto_zichtbaar(index: KringIndex, foto: PersonFoto, viewer_id: UUID | None) -> bool:
    if viewer_id is None:
        return False
    if foto.person_id == viewer_id:
        return True
    toegestaan = {UUID(k) for k in foto.kring_ids or []}
    gedeeld = (
        index.kringen_van(viewer_id) & index.kringen_van(foto.person_id) & toegestaan
    )
    return bool(gedeeld)


def foto_versie(foto: PersonFoto) -> str:
    """Cache-busting token for the photo URL: changes with every upload."""
    return str(int(foto.uploaded_at.timestamp()))


async def zichtbare_fotos(db: AsyncSession, viewer_id: UUID | None) -> dict[UUID, str]:
    """person_id -> version token, for every photo the viewer may see."""
    if viewer_id is None:
        return {}
    fotos = (await db.execute(select(PersonFoto))).scalars().all()
    if not fotos:
        return {}
    index = await kring_index(db)
    return {
        f.person_id: foto_versie(f)
        for f in fotos
        if foto_zichtbaar(index, f, viewer_id)
    }
