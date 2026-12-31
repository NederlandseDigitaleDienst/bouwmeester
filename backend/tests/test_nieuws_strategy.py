"""Tests voor het matchen van zoektermen tegen nieuwsfeeds.

Twee dingen die hier anders zijn dan bij tkconv, en die allebei fout
kunnen gaan zonder dat iemand het merkt:

De eerste ronde importeert niets. Een feed draagt 150 artikelen, tot
maanden terug; die in één keer posten zou de feature openen met een reeks
berichten over oud nieuws. Dezelfde keuze als bij tkconv, en daar was het
watermerk precies de plek waar een bug de hele feature stil hield.

Zoeken gebeurt aan onze kant, in titel plus teaser. Dat is alles wat de
feeds dragen.
"""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import pytest

from bouwmeester.services.import_strategies import nieuws as mod
from bouwmeester.services.import_strategies.nieuws import NieuwsStrategy
from bouwmeester.services.nieuws_client import NieuwsClient, NieuwsItem, _datum


def _abo(term: str, actief: bool = True):
    return SimpleNamespace(
        id=uuid4(),
        term=term,
        term_genormaliseerd=term.lower(),
        actief=actief,
        zoekopdracht=lambda: term,
    )


def _artikel(titel: str, teaser: str = "", dagen_terug: int = 0, gid: str = ""):
    return NieuwsItem(
        gid=gid or titel,
        titel=titel,
        samenvatting=teaser,
        link=f"https://example.org/{abs(hash(titel)) % 1000}",
        gepubliceerd=datetime(2026, 9, 23 - dagen_terug, 10, 0, tzinfo=UTC),
        bron="iBestuur",
    )


class _VasteClient(NieuwsClient):
    """Levert een vaste lijst in plaats van een echte feed."""

    def __init__(self, artikelen, body: str = ""):
        super().__init__(etags={})
        self._artikelen = artikelen
        self._body = body
        self.opgehaald: list[str] = []

    async def haal(self, url: str, bron: str):
        return self._artikelen

    async def haal_artikel(self, url: str) -> str:
        self.opgehaald.append(url)
        return self._body


@pytest.fixture(autouse=True)
def _schoon_watermerk():
    mod.reset_watermerk()
    yield
    mod.reset_watermerk()


def _strategie(abonnementen, artikelen):
    s = NieuwsStrategy()
    s.abonnementen = abonnementen
    s.bronnen = [SimpleNamespace(naam="iBestuur", feed_url="https://x/feed")]
    return s, _VasteClient(artikelen)


class TestEersteRonde:
    async def test_importeert_niets(self):
        """Anders opent de feature met 150 artikelen oud nieuws."""
        s, client = _strategie(
            [_abo("Nederlandse Digitale Dienst")],
            [_artikel("Nederlandse Digitale Dienst krijgt vorm", dagen_terug=5)],
        )
        assert await s.fetch_items(client=client, since=None, limit=50) == []

    async def test_zet_wel_het_watermerk(self):
        """Zonder dit blijft elke volgende ronde ook leeg."""
        s, client = _strategie(
            [_abo("Nederlandse Digitale Dienst")],
            [_artikel("Nederlandse Digitale Dienst krijgt vorm", dagen_terug=5)],
        )
        await s.fetch_items(client=client, since=None, limit=50)
        assert mod._WATERMERK is not None


class TestTweedeRonde:
    async def test_nieuw_artikel_komt_door(self):
        oud = _artikel("Oud bericht over NLDD", dagen_terug=5)
        s, client = _strategie([_abo("NLDD")], [oud])
        await s.fetch_items(client=client, since=None, limit=50)

        nieuw = _artikel("NLDD krijgt vorm", dagen_terug=0)
        s2, client2 = _strategie([_abo("NLDD")], [oud, nieuw])
        s2.abonnementen = s.abonnementen
        items = await s2.fetch_items(client=client2, since=None, limit=50)

        assert [i.titel for i in items] == ["NLDD krijgt vorm"]

    async def test_al_gezien_artikel_komt_niet_opnieuw(self):
        oud = _artikel("NLDD krijgt vorm", dagen_terug=1)
        s, client = _strategie([_abo("NLDD")], [oud])
        await s.fetch_items(client=client, since=None, limit=50)

        s2, client2 = _strategie(s.abonnementen, [oud])
        assert await s2.fetch_items(client=client2, since=None, limit=50) == []


class TestMatchen:
    async def _match(self, abonnementen, artikelen):
        s, client = _strategie(abonnementen, artikelen)
        await s.fetch_items(client=client, since=None, limit=50)
        s2, client2 = _strategie(abonnementen, artikelen)
        # Verse artikelen zodat ze boven het watermerk liggen.
        vers = [
            _artikel(a.titel, a.samenvatting, dagen_terug=-1, gid=a.gid)
            for a in artikelen
        ]
        s2.bronnen = s.bronnen
        return await s2.fetch_items(client=_VasteClient(vers), since=None, limit=50)

    async def test_term_in_de_titel(self):
        items = await self._match(
            [_abo("Nederlandse Digitale Dienst")],
            [_artikel("Nederlandse Digitale Dienst krijgt vorm")],
        )
        assert len(items) == 1

    async def test_term_in_de_teaser(self):
        """De kop noemt het onderwerp niet altijd; de eerste zin wel."""
        items = await self._match(
            [_abo("RegelRecht")],
            [_artikel("Kabinet kiest voor e-facturatie", "RegelRecht werkt dit uit.")],
        )
        assert len(items) == 1

    async def test_hoofdletters_maken_niet_uit(self):
        items = await self._match(
            [_abo("digitale dienst")],
            [_artikel("Digitale Dienst krijgt vorm")],
        )
        assert len(items) == 1

    async def test_zonder_treffer_geen_item(self):
        items = await self._match(
            [_abo("RegelRecht")],
            [_artikel("Gemeente vernieuwt bermbeheer")],
        )
        assert items == []

    async def test_gepauzeerde_term_telt_niet(self):
        items = await self._match(
            [_abo("NLDD", actief=False)],
            [_artikel("NLDD krijgt vorm")],
        )
        assert items == []

    async def test_treffers_worden_vastgelegd(self):
        """`_process_item` heeft nodig welke term het artikel aandroeg."""
        abo = _abo("NLDD")
        s, client = _strategie([abo], [_artikel("Oud", dagen_terug=5)])
        await s.fetch_items(client=client, since=None, limit=50)

        vers = _artikel("NLDD krijgt vorm", dagen_terug=-1)
        s2, _ = _strategie([abo], [vers])
        await s2.fetch_items(client=_VasteClient([vers]), since=None, limit=50)

        assert s2.treffers[vers.gid] == [abo.id]


class TestArtikelOphalen:
    """De body wordt opgehaald, maar alleen waar dat iets oplevert."""

    async def test_eerste_ronde_haalt_niets_op(self):
        """150 pagina's ophalen om er nul te posten is verkeer voor niets."""
        s = NieuwsStrategy()
        s.abonnementen = [_abo("NLDD")]
        s.bronnen = [SimpleNamespace(naam="iBestuur", feed_url="https://x/feed")]
        client = _VasteClient([_artikel("NLDD krijgt vorm", dagen_terug=3)])

        await s.fetch_items(client=client, since=None, limit=50)

        assert client.opgehaald == []

    async def test_term_alleen_in_de_body_wordt_gevonden(self):
        """Precies het gemiste geval van 23 september 2026.

        De teaser van "Strategische inzet digitalisering" noemt geen
        enkele zoekterm; het artikel gaat wel over de NLDD.
        """
        abo = _abo("Nederlandse Digitale Dienst")
        bronnen = [SimpleNamespace(naam="iBestuur", feed_url="https://x/feed")]

        s = NieuwsStrategy()
        s.abonnementen = [abo]
        s.bronnen = bronnen
        await s.fetch_items(
            client=_VasteClient([_artikel("Oud", dagen_terug=5)]),
            since=None,
            limit=50,
        )

        vers = _artikel(
            "Strategische inzet digitalisering: wat staat er op de rol?",
            "In de Kamerbrief staan veel voornemens.",
            dagen_terug=-1,
        )
        s2 = NieuwsStrategy()
        s2.abonnementen = [abo]
        s2.bronnen = bronnen
        client = _VasteClient(
            [vers], body="De Nederlandse Digitale Dienst rapporteert eind 2026."
        )
        items = await s2.fetch_items(client=client, since=None, limit=50)

        assert len(items) == 1
        assert client.opgehaald == [vers.link]
        # Het model krijgt de tekst waarin ook gezocht is.
        assert "Nederlandse Digitale Dienst" in items[0].document_tekst

    async def test_mislukte_fetch_laat_de_teaser_gelden(self):
        """Een stukgelopen scraper mag geen artikelen laten verdwijnen."""
        abo = _abo("NLDD")
        bronnen = [SimpleNamespace(naam="iBestuur", feed_url="https://x/feed")]

        s = NieuwsStrategy()
        s.abonnementen = [abo]
        s.bronnen = bronnen
        await s.fetch_items(
            client=_VasteClient([_artikel("Oud", dagen_terug=5)]),
            since=None,
            limit=50,
        )

        vers = _artikel("NLDD krijgt vorm", dagen_terug=-1)
        s2 = NieuwsStrategy()
        s2.abonnementen = [abo]
        s2.bronnen = bronnen
        # Lege body: de fetch is mislukt of de opmaak is veranderd.
        items = await s2.fetch_items(
            client=_VasteClient([vers], body=""), since=None, limit=50
        )

        assert len(items) == 1


class TestVorm:
    async def test_categorie_en_bron_staan_erbij(self):
        abo = _abo("NLDD")
        s, client = _strategie([abo], [_artikel("Oud", dagen_terug=5)])
        await s.fetch_items(client=client, since=None, limit=50)

        vers = _artikel("NLDD krijgt vorm", "Een teaser.", dagen_terug=-1)
        s2, _ = _strategie([abo], [vers])
        items = await s2.fetch_items(client=_VasteClient([vers]), since=None, limit=50)

        item = items[0]
        assert item.extra_data["categorie"] == "nieuws"
        assert item.extra_data["publicatie"] == "iBestuur"
        # Het model krijgt niet meer tekst dan waarin gezocht is.
        assert "NLDD krijgt vorm" in item.document_tekst
        assert "Een teaser." in item.document_tekst


class TestGrensPerFeed:
    """Twee feeds lopen niet gelijk op."""

    def _twee(self, a, b):
        s = NieuwsStrategy()
        s.abonnementen = [_abo("NLDD")]
        s.bronnen = [
            SimpleNamespace(naam="A", feed_url="a"),
            SimpleNamespace(naam="B", feed_url="b"),
        ]
        client = _VasteClient([])

        async def haal(url, bron):
            return {"a": a, "b": b}[url]

        client.haal = haal
        return s, client

    async def _ronde(self, a, b, limit=50):
        s, client = self._twee(a, b)
        items = await s.fetch_items(client=client, since=None, limit=limit)
        return [i.titel for i in items]

    async def test_een_drukke_feed_houdt_de_andere_niet_tegen(self):
        start = _artikel("begin", dagen_terug=5)
        await self._ronde([start], [start])
        # B is even weg; A schuift door.
        assert await self._ronde([_artikel("NLDD a", dagen_terug=1)], []) == ["NLDD a"]
        assert await self._ronde([], [_artikel("NLDD b", dagen_terug=2)]) == ["NLDD b"]

    async def test_een_nieuw_proces_begint_bij_de_feed_die_achterloopt(self):
        start = _artikel("begin", dagen_terug=5)
        await self._ronde([start], [start])
        await self._ronde([_artikel("NLDD a", dagen_terug=1)], [])
        assert mod.huidig_watermerk() == start.gepubliceerd

    async def test_een_herstart_na_de_eerste_ronde_haalt_geen_oud_nieuws(self):
        """Ook niet als een van de feeds al lang niets nieuws had."""
        feed_a = [_artikel("NLDD a", dagen_terug=3), _artikel("a", dagen_terug=1)]
        feed_b = [_artikel("b", dagen_terug=20)]
        await self._ronde(feed_a, feed_b)
        bewaard = mod.huidig_watermerk()
        mod.reset_watermerk()
        mod.herstel_watermerk(bewaard)
        assert await self._ronde(feed_a, feed_b) == []

    async def test_een_artikel_uit_de_toekomst_zet_de_grens_niet_vooruit(self):
        start = _artikel("begin", dagen_terug=5)
        await self._ronde([start], [start])
        vooruit = _artikel("NLDD later")
        vooruit.gepubliceerd = datetime.now(UTC) + timedelta(days=30)
        await self._ronde([vooruit], [vooruit])
        assert mod.huidig_watermerk() <= datetime.now(UTC)

    async def test_wat_boven_de_limiet_valt_komt_de_ronde_erna(self):
        start = _artikel("begin", dagen_terug=5)
        await self._ronde([start], [])
        feed = [_artikel("NLDD 1", dagen_terug=2), _artikel("NLDD 2", dagen_terug=1)]
        mod._ETAGS["a"] = "x"
        assert await self._ronde(feed, [], limit=1) == ["NLDD 1"]
        assert mod._ETAGS == {}
        assert await self._ronde(feed, []) == ["NLDD 2"]


def test_datum_zonder_zone_is_te_vergelijken():
    assert _datum("Thu, 31 Dec 2026 10:00:00 -0000").tzinfo is not None
    assert _datum("2026-12-31T10:00:00").tzinfo is not None
