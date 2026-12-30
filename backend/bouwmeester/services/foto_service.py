"""Smoelenboek photos: processing, consent text and who may see which photo.

A photo is visible to its owner, and to someone who shares a circle with the
owner, provided the consent covers the part of the circle (eenheid or
samenwerkingsverband) that person is in. A circle the owner joined later, or a
part added to the circle later, is not covered until they consent again; the
people who were covered keep seeing the photo. A circle the owner left no
longer sees it. Everything else gets the same 404, so a refusal does
not reveal that a photo exists.
"""

from __future__ import annotations

import hashlib
import io
import json
from uuid import UUID

from PIL import Image, ImageOps, UnidentifiedImageError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from bouwmeester.models.person_foto import PersonFoto
from bouwmeester.services.kring_service import KringIndex, KringScope, kring_index

MAX_FOTO_BYTES = 5 * 1024 * 1024
# A 5 MB PNG can declare a huge canvas that only exists once decoded; the
# size check runs on the header, before anything is decoded.
MAX_FOTO_PIXELS = 40_000_000
FOTO_ZIJDE = 512
# Only these decoders ever see an upload. JPEG includes MPO, a JPEG with extra
# images behind the first, which is how many phones save a photo.
TOEGESTANE_FORMATEN = ("JPEG", "PNG", "WEBP")


class FotoOngeldigError(ValueError):
    """The upload is not a usable photo; the message is shown to the user."""


def verwerk_foto(data: bytes) -> bytes:
    """Return a 512px square WebP of *data*, without EXIF or other metadata.

    Re-encoding is what strips the metadata: only pixels are written back.
    """
    if len(data) > MAX_FOTO_BYTES:
        raise FotoOngeldigError("De foto is groter dan 5 MB.")
    try:
        img = Image.open(io.BytesIO(data), formats=TOEGESTANE_FORMATEN)
    except Image.DecompressionBombError as exc:
        # Pillow refuses a very large canvas before the check below.
        raise FotoOngeldigError("De foto heeft te veel pixels.") from exc
    except (UnidentifiedImageError, OSError) as exc:
        raise FotoOngeldigError(
            "Dit bestand is geen foto (JPEG, PNG of WebP)."
        ) from exc
    width, height = img.size
    if width * height > MAX_FOTO_PIXELS:
        raise FotoOngeldigError("De foto heeft te veel pixels.")
    try:
        img = ImageOps.exif_transpose(img)
        img = ImageOps.fit(
            img.convert("RGB"), (FOTO_ZIJDE, FOTO_ZIJDE), Image.Resampling.LANCZOS
        )
    # SyntaxError is how Pillow reports a damaged PNG.
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError) as exc:
        raise FotoOngeldigError("Deze foto kon niet worden gelezen.") from exc
    out = io.BytesIO()
    img.save(out, format="WEBP", quality=85, method=4)
    return out.getvalue()


def toestemmingstekst(scopes: list[KringScope]) -> str:
    """The consent sentence, naming who will see the photo.

    It names the parts of each circle too: the circle's name alone would not
    tell that the group behind it has grown.
    """
    namen = [
        f"{s.kring.naam} ({', '.join(o.naam for o in s.onderdelen)})" for s in scopes
    ]
    wie = " en ".join([", ".join(namen[:-1]), namen[-1]] if len(namen) > 1 else namen)
    return (
        f"Mijn foto is in Bouwmeester te zien voor collega's in {wie}. "
        "Verwijder ik de foto, dan is hij meteen weg."
    )


def toestemmingsbereik(scopes: list[KringScope]) -> dict[str, list[str]]:
    """What consent given now covers: circle id -> keys of its parts."""
    return {str(s.kring.id): sorted(o.key for o in s.onderdelen) for s in scopes}


def toestemmingsversie(scopes: list[KringScope]) -> str:
    """Token for exactly this text and this group of people."""
    inhoud = [toestemmingstekst(scopes), toestemmingsbereik(scopes)]
    return hashlib.sha256(json.dumps(inhoud, sort_keys=True).encode()).hexdigest()[:16]


def kringen_voor_toestemming(index: KringIndex, person_id: UUID) -> list[KringScope]:
    ids = index.kringen_van(person_id)
    return [s for s in index.scopes if s.kring.id in ids]


def toestemming_actueel(foto: PersonFoto, scopes: list[KringScope]) -> bool:
    """Whether the consent covers everyone who could see the photo now.

    A circle that shrank or got another name asks nothing new.
    """
    return all(len(s.gedekt(_sleutels(foto, s))) == len(s.onderdelen) for s in scopes)


def _sleutels(foto: PersonFoto, scope: KringScope) -> set[str]:
    return set((foto.bereik or {}).get(str(scope.kring.id), []))


def foto_zichtbaar(index: KringIndex, foto: PersonFoto, viewer_id: UUID | None) -> bool:
    if viewer_id is None:
        return False
    if foto.person_id == viewer_id:
        return True
    return any(
        viewer_id in o.leden
        for s in kringen_voor_toestemming(index, foto.person_id)
        for o in s.gedekt(_sleutels(foto, s))
    )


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
