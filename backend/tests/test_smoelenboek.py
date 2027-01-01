"""Smoelenboek: circles, photos with consent, the name choice, and ended
placements of circle units.

The rule under test: a photo is visible to its owner and to people who share
a circle with the owner, provided the owner's consent covers the part of it the
viewer is in. Every other case is the same 404.
"""

import io
from datetime import date, timedelta

import pytest
from PIL import Image
from sqlalchemy import select

from bouwmeester.core.blob_store import get_blob_store
from bouwmeester.core.onboarding import _naam_en_foto_complete
from bouwmeester.models.activity import Activity
from bouwmeester.models.kring import Kring, KringEenheid, KringSamenwerkingsverband
from bouwmeester.models.organisatie_eenheid import OrganisatieEenheid
from bouwmeester.models.person_foto import PersonFoto
from bouwmeester.models.person_organisatie import PersonOrganisatieEenheid
from bouwmeester.models.persoon_samenwerkingsverband import (
    PersoonSamenwerkingsverband,
)
from bouwmeester.models.samenwerkingsverband import Samenwerkingsverband
from bouwmeester.repositories.organisatie_eenheid import OrganisatieEenheidRepository
from bouwmeester.services.foto_service import (
    MAX_FOTO_PIXELS,
    FotoOngeldigError,
    verwerk_foto,
)
from tests.factories import client_as, grant_role, make_org, make_person, place

YESTERDAY = date.today() - timedelta(days=1)


def _jpeg(size=(64, 48), exif=True) -> bytes:
    img = Image.new("RGB", size, (200, 30, 30))
    out = io.BytesIO()
    if exif:
        ex = Image.Exif()
        ex[0x010F] = "Testcamera"  # Make
        ex[0x9003] = "2020:01:01 00:00:00"  # DateTimeOriginal (in IFD0 is fine)
        img.save(out, format="JPEG", exif=ex.tobytes())
    else:
        img.save(out, format="JPEG")
    return out.getvalue()


@pytest.fixture
async def wereld(db_session):
    """A circle around one directie with a team below it, and an outsider."""
    ministerie = await make_org(db_session, "Ministerie A", "ministerie")
    directie = await make_org(db_session, "Directie K", "directie", ministerie)
    team = await make_org(db_session, "Team K1", "team", directie)
    elders = await make_org(db_session, "Directie Elders", "directie", ministerie)
    kring = Kring(naam="Kring K", slug="kring-k")
    db_session.add(kring)
    await db_session.flush()
    db_session.add(
        KringEenheid(
            kring_id=kring.id, organisatie_eenheid_id=directie.id, met_subeenheden=True
        )
    )

    lid = await make_person(db_session, "Lid Een")
    collega = await make_person(db_session, "Collega Twee")
    buiten = await make_person(db_session, "Buiten Drie")
    await place(db_session, lid, directie)
    await place(db_session, collega, team)
    await place(db_session, buiten, elders)
    for p, org in ((lid, directie), (collega, team), (buiten, elders)):
        await grant_role(db_session, p, "viewer", org)
    await db_session.flush()
    return {
        "kring": kring,
        "directie": directie,
        "team": team,
        "elders": elders,
        "lid": lid,
        "collega": collega,
        "buiten": buiten,
    }


async def _upload(c, data: bytes | None = None, *, toestemming=True, versie=None):
    if versie is None:
        mijn = (await c.get("/api/smoelenboek/mijn")).json()
        versie = mijn["toestemmingsversie"]
    return await c.put(
        "/api/smoelenboek/mijn/foto",
        files={"file": ("foto.jpg", data or _jpeg(), "image/jpeg")},
        data={
            "toestemming": "true" if toestemming else "false",
            "toestemmingsversie": versie,
        },
    )


# --- processing -----------------------------------------------------------


def test_verwerk_foto_strips_exif_and_squares():
    out = verwerk_foto(_jpeg((300, 200)))
    img = Image.open(io.BytesIO(out))
    assert img.format == "WEBP"
    assert img.size == (512, 512)
    assert not img.getexif()
    assert b"Testcamera" not in out


def test_verwerk_foto_refuses_non_images_and_huge_canvases(monkeypatch):
    with pytest.raises(FotoOngeldigError):
        verwerk_foto(b"%PDF-1.4 not an image")
    # A canvas above the pixel limit is refused from the header alone.
    monkeypatch.setattr(
        "bouwmeester.services.foto_service.MAX_FOTO_PIXELS", 100 * 100 - 1
    )
    with pytest.raises(FotoOngeldigError):
        verwerk_foto(_jpeg((100, 100)))
    assert MAX_FOTO_PIXELS >= 10_000_000


# --- consent and visibility -------------------------------------------------


async def test_mijn_names_the_circle(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        resp = await c.get("/api/smoelenboek/mijn")
        assert resp.status_code == 200, resp.text
        mijn = resp.json()
    assert [k["naam"] for k in mijn["kringen"]] == ["Kring K"]
    assert "Kring K" in mijn["toestemmingstekst"]
    assert mijn["heeft_foto"] is False


async def test_upload_without_consent_is_refused(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        resp = await _upload(c, toestemming=False)
    assert resp.status_code == 400
    assert await db_session.get(PersonFoto, wereld["lid"].id) is None


async def test_upload_with_stale_consent_text_is_refused(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        resp = await _upload(c, versie="0000000000000000")
    assert resp.status_code == 409


async def test_outside_any_circle_cannot_upload(db_session, wereld):
    async with client_as(db_session, wereld["buiten"]) as c:
        resp = await _upload(c, versie="")
    assert resp.status_code == 400


async def test_circle_sees_photo_outsider_gets_404(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        assert (await _upload(c)).status_code == 200
        eigen = await c.get(f"/api/smoelenboek/fotos/{wereld['lid'].id}")
        assert eigen.status_code == 200
        assert eigen.headers["content-type"] == "image/webp"
        assert eigen.headers["cache-control"] == "private, max-age=300"

    async with client_as(db_session, wereld["collega"]) as c:
        assert (
            await c.get(f"/api/smoelenboek/fotos/{wereld['lid'].id}")
        ).status_code == 200
        zichtbaar = (await c.get("/api/smoelenboek/fotos")).json()["fotos"]
        assert str(wereld["lid"].id) in zichtbaar

    async with client_as(db_session, wereld["buiten"]) as c:
        resp = await c.get(f"/api/smoelenboek/fotos/{wereld['lid'].id}")
        assert resp.status_code == 404
        assert (await c.get("/api/smoelenboek/fotos")).json()["fotos"] == {}
        # Same answer as for someone who has no photo at all.
        geen = await c.get(f"/api/smoelenboek/fotos/{wereld['collega'].id}")
        assert geen.status_code == 404
        assert geen.json() == resp.json()


async def test_ended_placement_ends_visibility(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        assert (await _upload(c)).status_code == 200
    plaatsing = (
        await db_session.execute(
            select(PersonOrganisatieEenheid).where(
                PersonOrganisatieEenheid.person_id == wereld["collega"].id
            )
        )
    ).scalar_one()
    plaatsing.eind_datum = YESTERDAY
    await db_session.flush()
    async with client_as(db_session, wereld["collega"]) as c:
        resp = await c.get(f"/api/smoelenboek/fotos/{wereld['lid'].id}")
    assert resp.status_code == 404


async def test_circle_joined_later_is_not_covered_by_old_consent(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        assert (await _upload(c)).status_code == 200
    # A second circle around the outsider's directie, and the owner joins it.
    tweede = Kring(naam="Kring L", slug="kring-l")
    db_session.add(tweede)
    await db_session.flush()
    db_session.add(
        KringEenheid(kring_id=tweede.id, organisatie_eenheid_id=wereld["elders"].id)
    )
    await place(db_session, wereld["lid"], wereld["elders"])
    await db_session.flush()
    async with client_as(db_session, wereld["buiten"]) as c:
        resp = await c.get(f"/api/smoelenboek/fotos/{wereld['lid'].id}")
    assert resp.status_code == 404
    async with client_as(db_session, wereld["lid"]) as c:
        mijn = (await c.get("/api/smoelenboek/mijn")).json()
    assert mijn["toestemming_actueel"] is False
    assert "Kring L" in mijn["toestemmingstekst"]


async def test_delete_withdraws_and_removes_the_file(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        assert (await _upload(c)).status_code == 200
        foto = await db_session.get(PersonFoto, wereld["lid"].id)
        key = foto.blob_key
        assert await get_blob_store().get(key) is not None
        resp = await c.delete("/api/smoelenboek/mijn/foto")
        assert resp.status_code == 200
        assert resp.json()["heeft_foto"] is False
    assert await db_session.get(PersonFoto, wereld["lid"].id) is None
    assert await get_blob_store().get(key) is None
    soorten = set((await db_session.execute(select(Activity.event_type))).scalars())
    assert {"person.foto_geplaatst", "person.foto_verwijderd"} <= soorten


async def test_new_upload_replaces_the_old_file(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        assert (await _upload(c)).status_code == 200
        eerste = (await db_session.get(PersonFoto, wereld["lid"].id)).blob_key
        assert (await _upload(c, _jpeg((80, 80)))).status_code == 200
    tweede = (await db_session.get(PersonFoto, wereld["lid"].id)).blob_key
    assert eerste != tweede
    assert await get_blob_store().get(eerste) is None


async def test_only_super_admin_deletes_someone_elses_photo(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        assert (await _upload(c)).status_code == 200
    async with client_as(db_session, wereld["collega"]) as c:
        resp = await c.delete(f"/api/smoelenboek/fotos/{wereld['lid'].id}")
        assert resp.status_code == 403
    beheerder = await make_person(db_session, "Beheerder")
    await grant_role(db_session, beheerder, "super_admin")
    async with client_as(db_session, beheerder) as c:
        resp = await c.delete(f"/api/smoelenboek/fotos/{wereld['lid'].id}")
        assert resp.status_code == 204
    assert await db_session.get(PersonFoto, wereld["lid"].id) is None


# --- the smoelenboek page and the name choice ------------------------------


async def test_smoelenboek_lists_circle_members_only(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        data = (await c.get("/api/smoelenboek")).json()
    namen = {p["naam"] for p in data["personen"]}
    assert namen == {"Lid Een", "Collega Twee"}
    assert data["kring"]["slug"] == "kring-k"
    # The werkgever of an in-dienst placement is the first organisation above
    # the team and directie: here, the ministry.
    collega = next(p for p in data["personen"] if p["naam"] == "Collega Twee")
    assert collega["plaatsingen"][0]["in_dienst_bij"]["naam"] == "Ministerie A"
    async with client_as(db_session, wereld["buiten"]) as c:
        leeg = (await c.get("/api/smoelenboek")).json()
        assert leeg["kringen"] == [] and leeg["personen"] == []
        assert (await c.get("/api/smoelenboek?kring=kring-k")).status_code == 404


async def test_an_agent_is_no_colleague(db_session, wereld):
    agent = await make_person(db_session, "Agent Vijf", account=False)
    agent.is_agent = True
    plek = await db_session.scalar(
        select(PersonOrganisatieEenheid.organisatie_eenheid_id).where(
            PersonOrganisatieEenheid.person_id == wereld["lid"].id
        )
    )
    await place(db_session, agent, await db_session.get(OrganisatieEenheid, plek))
    async with client_as(db_session, wereld["lid"]) as c:
        data = (await c.get("/api/smoelenboek")).json()
    assert "Agent Vijf" not in {p["naam"] for p in data["personen"]}
    repo = OrganisatieEenheidRepository(db_session)
    met_agent = await repo.count_personen_batch([plek])
    agent.is_agent = False
    await db_session.flush()
    assert await repo.count_personen_batch([plek]) == {plek: met_agent[plek] + 1}


async def test_privacy_choice_is_recorded(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        resp = await c.put(
            "/api/smoelenboek/mijn/keuze", json={"alleen_rol_tonen": True}
        )
    assert resp.status_code == 200
    assert resp.json()["alleen_rol_tonen"] is True
    assert resp.json()["privacykeuze_at"] is not None


# --- ended placements of circle units --------------------------------------


async def test_ended_circle_placement_hidden_from_outsiders(db_session, wereld):
    vertrokken = await make_person(db_session, "Vertrokken Vier")
    db_session.add(
        PersonOrganisatieEenheid(
            person_id=vertrokken.id,
            organisatie_eenheid_id=wereld["team"].id,
            dienstverband="in_dienst",
            start_datum=date.today() - timedelta(days=100),
            eind_datum=YESTERDAY,
        )
    )
    await db_session.flush()
    url = f"/api/people/{vertrokken.id}/organisaties?actief=false"
    async with client_as(db_session, wereld["buiten"]) as c:
        assert (await c.get(url)).json() == []
    async with client_as(db_session, wereld["lid"]) as c:
        rijen = (await c.get(url)).json()
    assert [r["organisatie_eenheid_id"] for r in rijen] == [str(wereld["team"].id)]


def test_phone_photo_in_mpo_format_is_accepted():
    """Phones save a JPEG with a second image behind it; Pillow calls it MPO."""
    img = Image.new("RGB", (64, 48), (200, 30, 30))
    out = io.BytesIO()
    img.save(out, format="MPO", save_all=True, append_images=[img])
    assert Image.open(io.BytesIO(out.getvalue())).format == "MPO"
    assert Image.open(io.BytesIO(verwerk_foto(out.getvalue()))).size == (512, 512)


def test_a_huge_canvas_is_refused_not_a_crash(monkeypatch):
    """Pillow raises its own error above its limit, before our check runs."""
    monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 100)
    with pytest.raises(FotoOngeldigError, match="pixels"):
        verwerk_foto(_jpeg())


def test_a_damaged_png_is_refused_not_a_crash():
    buf = io.BytesIO()
    Image.new("RGB", (64, 64)).save(buf, format="PNG")
    data = bytearray(buf.getvalue())
    # A broken chunk name after the header: Pillow raises SyntaxError.
    i = data.index(b"IDAT")
    data[i : i + 4] = b"\x00\x01\x02\x03"
    with pytest.raises(FotoOngeldigError):
        verwerk_foto(bytes(data))


async def test_merging_and_deleting_people_cleans_up_photos(db_session, wereld):
    """Both have a photo (one row per person), and one objected to their name."""
    store = get_blob_store()
    keys = {}
    for wie in ("lid", "collega"):
        async with client_as(db_session, wereld[wie]) as c:
            assert (await _upload(c)).status_code == 200
        foto = await db_session.get(PersonFoto, wereld[wie].id)
        keys[wie] = foto.blob_key
    wereld["collega"].alleen_rol_tonen = True
    beheer = await make_person(db_session, "Beheer Foto")
    await grant_role(db_session, beheer, "super_admin")
    doel = wereld["lid"].id
    async with client_as(db_session, beheer) as c:
        resp = await c.post(
            "/api/people/merge",
            json={"target_id": str(doel), "source_ids": [str(wereld["collega"].id)]},
        )
        assert resp.status_code == 200, resp.text
        assert await store.get(keys["lid"]) is not None
        assert await store.get(keys["collega"]) is None
        await db_session.refresh(wereld["lid"])
        assert wereld["lid"].alleen_rol_tonen is True
        assert (await c.delete(f"/api/people/{doel}")).status_code == 204
    assert await store.get(keys["lid"]) is None


async def test_a_part_added_to_the_circle_needs_new_consent(db_session, wereld):
    """People brought in by an eenheid added later do not see existing photos."""
    foto_url = f"/api/smoelenboek/fotos/{wereld['lid'].id}"
    async with client_as(db_session, wereld["lid"]) as c:
        assert (await _upload(c)).status_code == 200
        oud = (await c.get("/api/smoelenboek/mijn")).json()
    db_session.add(
        KringEenheid(
            kring_id=wereld["kring"].id, organisatie_eenheid_id=wereld["elders"].id
        )
    )
    await db_session.flush()

    async with client_as(db_session, wereld["buiten"]) as c:
        assert (await c.get(foto_url)).status_code == 404
        assert (await c.get("/api/smoelenboek/fotos")).json()["fotos"] == {}
        lijst = (await c.get("/api/smoelenboek")).json()["personen"]
        assert {p["naam"]: p["foto_versie"] for p in lijst}["Lid Een"] is None
    async with client_as(db_session, wereld["collega"]) as c:
        assert (await c.get(foto_url)).status_code == 200
    assert not await _naam_en_foto_complete(db_session, wereld["lid"].id)

    async with client_as(db_session, wereld["lid"]) as c:
        mijn = (await c.get("/api/smoelenboek/mijn")).json()
        assert mijn["toestemming_actueel"] is False
        assert "Directie Elders" in mijn["toestemmingstekst"]
        url = "/api/smoelenboek/mijn/foto/toestemming"
        # The version read before the circle grew no longer counts.
        resp = await c.put(url, json={"toestemmingsversie": oud["toestemmingsversie"]})
        assert resp.status_code == 409
        resp = await c.put(url, json={"toestemmingsversie": mijn["toestemmingsversie"]})
        assert resp.status_code == 200
        assert resp.json()["toestemming_actueel"] is True
    assert await _naam_en_foto_complete(db_session, wereld["lid"].id)
    async with client_as(db_session, wereld["buiten"]) as c:
        assert (await c.get(foto_url)).status_code == 200


async def test_a_samenwerkingsverband_added_later_needs_new_consent(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        assert (await _upload(c)).status_code == 200
    svb = Samenwerkingsverband(naam="Programma P", type="programma")
    db_session.add(svb)
    await db_session.flush()
    db_session.add_all(
        [
            KringSamenwerkingsverband(
                kring_id=wereld["kring"].id, samenwerkingsverband_id=svb.id
            ),
            PersoonSamenwerkingsverband(
                person_id=wereld["buiten"].id,
                samenwerkingsverband_id=svb.id,
                start_datum=date.today(),
            ),
        ]
    )
    await db_session.flush()
    async with client_as(db_session, wereld["buiten"]) as c:
        resp = await c.get(f"/api/smoelenboek/fotos/{wereld['lid'].id}")
    assert resp.status_code == 404


async def test_no_new_consent_when_nobody_new_can_see_the_photo(db_session, wereld):
    """A team already covered, a rename, or a circle that shrinks asks nothing."""
    async with client_as(db_session, wereld["lid"]) as c:
        assert (await _upload(c)).status_code == 200
        db_session.add(
            KringEenheid(
                kring_id=wereld["kring"].id, organisatie_eenheid_id=wereld["team"].id
            )
        )
        wereld["kring"].naam = "Kring Anders"
        await db_session.flush()
        mijn = (await c.get("/api/smoelenboek/mijn")).json()
        assert mijn["toestemming_actueel"] is True

        for e in (await db_session.execute(select(KringEenheid))).scalars():
            if e.organisatie_eenheid_id == wereld["team"].id:
                await db_session.delete(e)
            else:
                e.met_subeenheden = False
        await db_session.flush()
        mijn = (await c.get("/api/smoelenboek/mijn")).json()
        assert mijn["toestemming_actueel"] is True


async def test_consent_without_a_photo_is_404(db_session, wereld):
    async with client_as(db_session, wereld["lid"]) as c:
        resp = await c.put(
            "/api/smoelenboek/mijn/foto/toestemming", json={"toestemmingsversie": "x"}
        )
    assert resp.status_code == 404
