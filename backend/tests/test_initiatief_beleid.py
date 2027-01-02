"""What an initiatief works on, and the Kamerstukken that are for it."""

import uuid
from datetime import date, timedelta

import pytest

from bouwmeester.models.corpus_node import CorpusNode
from bouwmeester.models.edge import Edge
from bouwmeester.models.edge_type import EdgeType
from bouwmeester.models.initiatief import Initiatief
from bouwmeester.models.parlementair_abonnement import (
    SCOPE_INITIATIEF,
    ParlementairAbonnement,
)
from bouwmeester.models.parlementair_item import ParlementairItem, SuggestedEdge
from bouwmeester.models.parlementair_treffer import ParlementairTreffer
from bouwmeester.models.resource_permission import ResourcePermission
from tests.factories import client_as, grant_role, make_org, make_person, place

VANDAAG = date.today()


@pytest.fixture
async def wereld(db_session):
    db = db_session
    eenheid = await make_org(db, "Directie Beleid", "directie")
    wie = {}
    initiatief = Initiatief(id=uuid.uuid4(), naam="Portaal", slug="portaal")
    db.add(initiatief)
    for naam, rol in (("lid", "contributor"), ("kijker", "viewer"), ("buiten", None)):
        wie[naam] = await make_person(db, f"{naam} beleid")
        await place(db, wie[naam], eenheid)
        await grant_role(db, wie[naam], "editor", eenheid)
        if rol:
            db.add(
                ResourcePermission(
                    person_id=wie[naam].id,
                    resource_type="initiatief",
                    resource_id=initiatief.id,
                    rol=rol,
                )
            )
    for soort in ("adresseert", "leidt_tot", "draagt_bij_aan", "verwijst_naar"):
        if await db.get(EdgeType, soort) is None:
            db.add(EdgeType(id=soort, label_nl=soort, label_en=soort))
    nodes = {
        titel: CorpusNode(title=titel, node_type=soort)
        for titel, soort in (
            ("Overal inloggen", "probleem"),
            ("Eén portaal", "maatregel"),
            ("Andere maatregel", "maatregel"),
            ("Minder tijd kwijt", "effect"),
            ("Zaken op één plek", "doel"),
            ("Een ander doel", "doel"),
            ("Dossier", "dossier"),
        )
    }
    db.add_all(nodes.values())
    await db.flush()

    def edge(van, naar, soort):
        return Edge(
            from_node_id=nodes[van].id, to_node_id=nodes[naar].id, edge_type_id=soort
        )

    db.add_all(
        [
            edge("Eén portaal", "Overal inloggen", "adresseert"),
            edge("Eén portaal", "Minder tijd kwijt", "leidt_tot"),
            edge("Minder tijd kwijt", "Zaken op één plek", "draagt_bij_aan"),
            # Another way to the same goal, and something it only refers to.
            edge("Andere maatregel", "Minder tijd kwijt", "leidt_tot"),
            edge("Eén portaal", "Een ander doel", "verwijst_naar"),
        ]
    )
    await db.flush()
    return {**wie, "initiatief": initiatief, "nodes": nodes}


def _stuk(titel, *, type_="motie", dagen=1, **velden):
    uid = uuid.uuid4()
    return ParlementairItem(
        id=uid,
        type=type_,
        zaak_id=str(uid),
        zaak_nummer=titel,
        titel=titel,
        onderwerp=titel,
        bron="tweede_kamer",
        status=velden.pop("status", "imported"),
        datum=VANDAAG - timedelta(days=dagen),
        **velden,
    )


async def test_koppelen_toont_doel_en_de_weg_terug(db_session, wereld):
    basis = f"/api/initiatieven/{wereld['initiatief'].id}/onderwerpen"
    portaal = wereld["nodes"]["Eén portaal"]
    async with client_as(db_session, wereld["lid"]) as c:
        for _ in range(2):  # Twice is the same as once.
            resp = await c.post(basis, json={"node_id": str(portaal.id)})
            assert resp.status_code == 201, resp.text
        [rij] = resp.json()
        assert rij["titel"] == "Eén portaal"
        assert [d["titel"] for d in rij["doelen"]] == ["Zaken op één plek"]

        terug = (await c.get(f"/api/nodes/{portaal.id}/koppelingen")).json()
        assert [k["titel"] for k in terug] == ["Portaal"]

        assert (await c.delete(f"{basis}/{portaal.id}")).status_code == 204
        assert (await c.get(basis)).json() == []
        assert (await c.delete(f"{basis}/{portaal.id}")).status_code == 404


@pytest.mark.parametrize("titel", ["Zaken op één plek", "Minder tijd kwijt", "Dossier"])
async def test_aan_een_doel_werk_je_via_iets_anders(db_session, wereld, titel):
    async with client_as(db_session, wereld["lid"]) as c:
        resp = await c.post(
            f"/api/initiatieven/{wereld['initiatief'].id}/onderwerpen",
            json={"node_id": str(wereld["nodes"][titel].id)},
        )
    assert resp.status_code == 400


async def test_keten_loopt_van_probleem_naar_doel(db_session, wereld):
    async def keten(titel):
        async with client_as(db_session, wereld["lid"]) as c:
            resp = await c.get(f"/api/nodes/{wereld['nodes'][titel].id}/keten")
        return [n["titel"] for n in resp.json()]

    hele = ["Overal inloggen", "Eén portaal", "Minder tijd kwijt", "Zaken op één plek"]
    assert await keten("Eén portaal") == hele
    assert await keten("Overal inloggen") == hele
    # From the goal you see every way to it.
    assert await keten("Zaken op één plek") == [
        "Overal inloggen",
        "Andere maatregel",
        *hele[1:],
    ]
    assert await keten("Andere maatregel") == ["Andere maatregel", *hele[2:]]
    assert await keten("Een ander doel") == []
    assert await keten("Dossier") == []


async def test_keten_volgt_effect_op_effect(db_session, wereld):
    """Between two effects the connection says which comes first."""
    eerst = CorpusNode(title="Portaal draait", node_type="effect")
    db_session.add(eerst)
    await db_session.flush()
    for van, naar in (("Eén portaal", eerst), (eerst, "Minder tijd kwijt")):
        db_session.add(
            Edge(
                from_node_id=getattr(van, "id", None) or wereld["nodes"][van].id,
                to_node_id=getattr(naar, "id", None) or wereld["nodes"][naar].id,
                edge_type_id="leidt_tot",
            )
        )
    await db_session.flush()

    async def keten(node):
        async with client_as(db_session, wereld["lid"]) as c:
            return [
                n["titel"] for n in (await c.get(f"/api/nodes/{node.id}/keten")).json()
            ]

    assert "Zaken op één plek" in await keten(eerst)
    assert "Andere maatregel" not in await keten(eerst)
    assert "Portaal draait" not in await keten(wereld["nodes"]["Andere maatregel"])


@pytest.fixture
async def met_stukken(db_session, wereld):
    db = db_session
    init = wereld["initiatief"].id
    async with client_as(db, wereld["lid"]) as c:
        await c.post(
            f"/api/initiatieven/{init}/onderwerpen",
            json={"node_id": str(wereld["nodes"]["Eén portaal"].id)},
        )
    term = ParlementairAbonnement(
        scope_type=SCOPE_INITIATIEF,
        scope_id=init,
        term="berichtenbox",
        term_genormaliseerd="berichtenbox",
    )
    uit = ParlementairAbonnement(
        scope_type=SCOPE_INITIATIEF,
        scope_id=init,
        term="uitgezet",
        term_genormaliseerd="uitgezet",
        actief=False,
    )
    hoog = {"relevantie_score": 80}
    stukken = {
        s.titel: s
        for s in (
            _stuk("Past bij portaal", dagen=1),
            _stuk("Noemt berichtenbox", dagen=2, extra_data=hoog),
            _stuk("Allebei", dagen=3, extra_data=hoog),
            _stuk("Verworpen voorstel", dagen=1),
            _stuk("Hoort bij een ander onderwerp", dagen=1),
            _stuk("Te weinig relevant", extra_data={"relevantie_score": 5}),
            _stuk("Noemt het even", dagen=4, extra_data={"relevantie_score": 45}),
            _stuk("Beslisnota bij de brief", dagen=5, extra_data=hoog),
            _stuk(
                "Agenda van de commissie",
                dagen=6,
                extra_data={**hoog, "categorie": "vergadering_vooruit"},
            ),
            _stuk("Term staat uit", extra_data=hoog),
            _stuk("Te oud", dagen=200, extra_data=hoog),
            _stuk("Nieuws", type_="nieuwsartikel", extra_data=hoog),
            _stuk("Afgewezen", status="rejected", extra_data=hoog),
        )
    }
    db.add_all([term, uit, *stukken.values()])
    await db.flush()

    def voorstel(titel, node, status="pending"):
        return SuggestedEdge(
            parlementair_item_id=stukken[titel].id,
            target_node_id=wereld["nodes"][node].id,
            edge_type_id="adresseert",
            confidence=0.8,
            status=status,
        )

    db.add_all(
        [
            voorstel("Past bij portaal", "Eén portaal"),
            voorstel("Allebei", "Eén portaal", "approved"),
            voorstel("Verworpen voorstel", "Eén portaal", "rejected"),
            voorstel("Hoort bij een ander onderwerp", "Andere maatregel"),
            *(
                ParlementairTreffer(
                    parlementair_item_id=stukken[titel].id, abonnement_id=term.id
                )
                for titel in (
                    "Noemt berichtenbox",
                    "Allebei",
                    "Te weinig relevant",
                    "Noemt het even",
                    "Beslisnota bij de brief",
                    "Agenda van de commissie",
                    "Te oud",
                    "Nieuws",
                    "Afgewezen",
                )
            ),
            ParlementairTreffer(
                parlementair_item_id=stukken["Term staat uit"].id, abonnement_id=uit.id
            ),
        ]
    )
    await db.flush()
    return {**wereld, "stukken": stukken, "term": term}


async def test_stukken_met_waarom_en_niets_anders(db_session, met_stukken):
    init = met_stukken["initiatief"].id
    async with client_as(db_session, met_stukken["kijker"]) as c:
        data = (await c.get(f"/api/initiatieven/{init}/stukken")).json()
    assert [
        (s["titel"], [n["titel"] for n in s["past_bij"]], s["termen"])
        for s in data["stukken"]
    ] == [
        ("Past bij portaal", ["Eén portaal"], []),
        ("Noemt berichtenbox", [], ["berichtenbox"]),
        ("Allebei", ["Eén portaal"], ["berichtenbox"]),
    ]
    assert (data["totaal"], data["terloops"]) == (3, 3)

    async with client_as(db_session, met_stukken["kijker"]) as c:
        alles = (await c.get(f"/api/initiatieven/{init}/stukken?terloops=true")).json()
    assert [s["titel"] for s in alles["stukken"]][3:] == [
        "Noemt het even",
        "Beslisnota bij de brief",
        "Agenda van de commissie",
    ]
    assert (alles["totaal"], alles["terloops"]) == (6, 0)


async def test_stukken_over_een_onderwerp(db_session, met_stukken):
    node = met_stukken["nodes"]["Eén portaal"].id
    async with client_as(db_session, met_stukken["buiten"]) as c:
        data = (await c.get(f"/api/nodes/{node}/stukken")).json()
    assert [s["titel"] for s in data["stukken"]] == ["Past bij portaal", "Allebei"]
    assert data["totaal"] == 2


async def test_wegklikken_raakt_alleen_deze_lijst(db_session, met_stukken):
    init = met_stukken["initiatief"].id
    stuk = met_stukken["stukken"]["Allebei"]
    weg = f"/api/initiatieven/{init}/stukken/{stuk.id}/weg"
    voor_wie = f"/api/parlementair/imports/{stuk.id}/initiatieven"
    async with client_as(db_session, met_stukken["lid"]) as c:

        async def lijst():
            data = (await c.get(f"/api/initiatieven/{init}/stukken")).json()
            return [s["titel"] for s in data["stukken"]]

        [voor] = (await c.get(voor_wie)).json()
        assert (voor["naam"], voor["termen"]) == ("Portaal", ["berichtenbox"])

        for _ in range(2):
            assert (await c.put(weg)).status_code == 204
        assert "Allebei" not in await lijst()
        assert (await c.get(voor_wie)).json() == []
        await db_session.refresh(stuk)
        await db_session.refresh(met_stukken["term"])
        assert stuk.status == "imported"
        assert met_stukken["term"].weggeklikt_totaal == 0

        assert (await c.delete(weg)).status_code == 204
        assert "Allebei" in await lijst()


async def test_wie_mag_wat(db_session, met_stukken):
    basis = f"/api/initiatieven/{met_stukken['initiatief'].id}"
    node = met_stukken["nodes"]["Eén portaal"].id
    stuk = met_stukken["stukken"]["Allebei"].id
    for naam, lezen, wijzigen in (("kijker", 200, 403), ("buiten", 404, 404)):
        async with client_as(db_session, met_stukken[naam]) as c:
            for pad in ("onderwerpen", "stukken"):
                assert (await c.get(f"{basis}/{pad}")).status_code == lezen
            for resp in (
                await c.post(f"{basis}/onderwerpen", json={"node_id": str(node)}),
                await c.delete(f"{basis}/onderwerpen/{node}"),
                await c.put(f"{basis}/stukken/{stuk}/weg"),
                await c.delete(f"{basis}/stukken/{stuk}/weg"),
            ):
                assert resp.status_code == wijzigen
    async with client_as(db_session, met_stukken["buiten"]) as c:
        voor = await c.get(f"/api/parlementair/imports/{stuk}/initiatieven")
        terug = await c.get(f"/api/nodes/{node}/koppelingen")
        assert voor.json() == terug.json() == []
