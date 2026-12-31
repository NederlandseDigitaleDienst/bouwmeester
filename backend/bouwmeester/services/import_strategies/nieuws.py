"""Volgt zoektermen in vakmedia over de digitale overheid.

Dezelfde zoektermen als de kamerstukken, dezelfde signaalcontext, een ander
soort bron. Wat een dossier is, verandert niet met het medium: "fundament"
is in een artikel van Binnenlands Bestuur net zo goed een metafoor als in
een kamerbrief.

Twee dingen werken hier anders dan bij `TkconvSearchStrategy`, en allebei
volgen ze uit wat de bron levert:

Zoeken gebeurt aan onze kant. Een nieuws-RSS heeft geen zoekparameter, dus
we halen de feed één keer op en matchen alle abonnementen tegen titel plus
teaser. Eén verzoek per bron per ronde, ongeacht het aantal zoektermen.

De artikeltekst wordt per artikel opgehaald. Geen van beide feeds draagt
`content:encoded` (gemeten 23 september 2026), dus de feed levert alleen
een teaser van 131 tot 345 tekens. Dat bleek te weinig: "Strategische
inzet digitalisering" (iBestuur, 23 september 2026) heeft een teaser
waarin geen enkele zoekterm voorkomt, terwijl de body de NLDD en de
overheidscloud allebei noemt.

Alleen voor artikelen boven het watermerk, dus in de praktijk een handvol
per ronde en niet de 150 uit de feed. Mislukt het ophalen, dan geldt de
teaser: een scraper die stukloopt op een nieuwe opmaak mag geen artikelen
laten verdwijnen.
"""

import logging
from datetime import UTC, date, datetime

from bouwmeester.models.nieuwsbron import Nieuwsbron
from bouwmeester.models.parlementair_abonnement import ParlementairAbonnement
from bouwmeester.services.import_strategies.base import FetchedItem, ImportStrategy
from bouwmeester.services.nieuws_client import NieuwsClient, NieuwsItem

logger = logging.getLogger(__name__)

ITEM_TYPE = "nieuwsartikel"

# ETags overleven de ronde, want de import-service bouwt elke ronde een
# verse client. Op de instantie zou de conditional GET nooit raak zijn.
# Zelfde reden als het watermerk in `tkconv.py`.
_ETAGS: dict[str, str] = {}

# Het watermerk, op moduleniveau en om dezelfde reden als bij tkconv: op de
# instantie zou het elke ronde op "nu" staan, en dan komt er nooit iets
# door omdat elk artikel per definitie al gepubliceerd is.
_WATERMERK: datetime | None = None

# feed-url -> het nieuwste artikel dat we van die feed behandeld hebben.
_GRENS_PER_FEED: dict[str, datetime] = {}


def reset_watermerk() -> None:
    """Voor tests: zet het procesgeheugen terug."""
    global _WATERMERK
    _WATERMERK = None
    _GRENS_PER_FEED.clear()


def huidig_watermerk() -> datetime | None:
    """Where this process has got to, for whoever keeps it across restarts."""
    return _WATERMERK


def herstel_watermerk(tijdstip: datetime | None) -> None:
    """Go on from where the process before this one had got to.

    Only when this process has no watermark of its own yet: one that is
    there is at least as new as what was kept.
    """
    global _WATERMERK  # noqa: PLW0603
    if _WATERMERK is None and tijdstip is not None:
        _WATERMERK = tijdstip
    _ETAGS.clear()


class NieuwsStrategy(ImportStrategy):
    """Zoekt de abonnementen van alle initiatieven in de nieuwsfeeds."""

    def __init__(self) -> None:
        self.abonnementen: list[ParlementairAbonnement] = []
        self.bronnen: list[Nieuwsbron] = []
        # docnr -> abonnement-ids, zoals bij tkconv: `_process_item` legt
        # de treffers vast en heeft nodig welke term het stuk aandroeg.
        self.treffers: dict[str, list] = {}
        self.verse_abonnementen: set = set()

    @property
    def item_type(self) -> str:
        return ITEM_TYPE

    @property
    def politieke_input_type(self) -> str:
        return "nieuwsartikel"

    @property
    def requires_llm(self) -> bool:
        return True

    @property
    def supports_ek(self) -> bool:
        return False

    @property
    def uses_tk_api(self) -> bool:
        return False

    @property
    def always_import(self) -> bool:
        # De zoekterm is de scope-check, net als bij de kamerstukken.
        return True

    @property
    def creates_corpus_node(self) -> bool:
        return True

    def build_client(self) -> NieuwsClient:
        return NieuwsClient(etags=_ETAGS)

    async def fetch_items(
        self,
        client: object,
        since: date | None,
        limit: int,
    ) -> list[FetchedItem]:
        if not isinstance(client, NieuwsClient):
            logger.error("NieuwsStrategy kreeg een %s", type(client).__name__)
            return []
        if not self.abonnementen or not self.bronnen:
            return []

        nu = datetime.now(UTC)
        eerste_ronde = _WATERMERK is None

        # Per feed een eigen grens. Met één grens voor alle feeds schuift een
        # drukke bron hem op voorbij een artikel dat een andere bron later in
        # zijn feed zet, of voorbij alles van een bron die even plat ligt.
        artikelen: list[tuple[str, NieuwsItem]] = []
        for bron in self.bronnen:
            url = bron.feed_url
            artikelen.extend((url, a) for a in await client.haal(url, bron.naam))
            _GRENS_PER_FEED.setdefault(url, _WATERMERK or nu)

        if eerste_ronde:
            # Zoals bij tkconv: de eerste ronde zet alleen het watermerk.
            # Anders opent de feature met een reeks berichten over artikelen
            # van vorige maand. Hier al stoppen, vóór de fetch: 150
            # artikelpagina's ophalen om er vervolgens nul te posten is
            # verkeer voor niets.
            #
            # Alle feeds beginnen bij het nieuwste artikel van allemaal, ook
            # een feed die zelf achterloopt. Anders neemt een herstart zijn
            # oude grens over en komt van de andere feeds alsnog oud nieuws.
            data = [min(a.gepubliceerd, nu) for _, a in artikelen if a.gepubliceerd]
            start = max(data, default=nu)
            _GRENS_PER_FEED.update({bron.feed_url: start for bron in self.bronnen})
            self._zet_watermerk()
            logger.info(
                "Nieuws: eerste ronde, watermerk gezet op %s (%d artikelen gelezen)",
                _WATERMERK,
                len(artikelen),
            )
            return []

        # Oud naar nieuw, zodat een limiet de nieuwste artikelen overlaat
        # voor de volgende ronde in plaats van ze weg te gooien. Artikelen
        # zonder datum vooraan: die kunnen we niet plaatsen.
        artikelen.sort(
            key=lambda paar: paar[1].gepubliceerd or datetime.min.replace(tzinfo=UTC)
        )
        grenzen = dict(_GRENS_PER_FEED)

        resultaten: list[FetchedItem] = []
        for url, artikel in artikelen:
            wanneer = artikel.gepubliceerd
            if wanneer is not None:
                if wanneer <= grenzen[url]:
                    continue
                # Nooit voorbij "nu": een artikel dat vooruit gedateerd is
                # hield anders alles tegen wat er tot die dag verschijnt.
                _GRENS_PER_FEED[url] = max(_GRENS_PER_FEED[url], min(wanneer, nu))

            # De artikeltekst vóór het matchen, want juist in de body
            # staat vaak het woord dat de teaser niet noemt. Gemeten
            # geval: "Strategische inzet digitalisering" (iBestuur, 23
            # september 2026) heeft een teaser van 131 tekens zonder één
            # van de zoektermen, terwijl de body de NLDD en de
            # overheidscloud allebei noemt.
            #
            # Alleen voor artikelen boven het watermerk, dus een handvol
            # per ronde in plaats van de 150 uit de feed.
            if artikel.link:
                artikel.volledige_tekst = await client.haal_artikel(artikel.link)

            ids = self._passende_abonnementen(artikel)
            if not ids:
                continue

            self.treffers[artikel.gid] = ids
            resultaten.append(self._naar_item(artikel, ids))
            if len(resultaten) >= limit:
                # Er ligt nog meer in deze feeds. Zonder dit antwoordt de
                # bron de volgende ronde "ongewijzigd" en blijft het liggen.
                _ETAGS.clear()
                break

        self._zet_watermerk()
        return resultaten

    def _zet_watermerk(self) -> None:
        """Bewaar de grens van de feed die het verst achterloopt.

        Dat is het punt waar een nieuw proces verder moet: later beginnen
        slaat over wat die feed nog had. Wat een andere feed al leverde
        herkent de import aan het artikelnummer.
        """
        global _WATERMERK
        _WATERMERK = min(_GRENS_PER_FEED[bron.feed_url] for bron in self.bronnen)

    def _passende_abonnementen(self, artikel: NieuwsItem) -> list:
        """Welke zoektermen komen voor in titel of teaser?

        Kleine letters aan beide kanten: een kop schrijft "Digitale
        Dienst" waar de term "digitale dienst" is, en dat is dezelfde
        treffer. De frase-vorm van tkconv (aanhalingstekens) heeft hier
        geen betekenis, want we matchen zelf op de hele string.
        """
        tekst = artikel.doorzoekbare_tekst.lower()
        return [
            a.id
            for a in self.abonnementen
            if a.actief and a.term_genormaliseerd and a.term_genormaliseerd in tekst
        ]

    def _naar_item(self, artikel: NieuwsItem, ids: list) -> FetchedItem:
        zoekopdracht = {a.id: a.zoekopdracht() for a in self.abonnementen}
        return FetchedItem(
            zaak_id=artikel.gid,
            zaak_nummer=artikel.gid,
            titel=artikel.titel,
            onderwerp=artikel.samenvatting,
            datum=artikel.gepubliceerd.date() if artikel.gepubliceerd else None,
            # Precies de tekst waarin ook gezocht is: titel, teaser en de
            # artikeltekst als die is opgehaald. Het model krijgt niet
            # meer dan wij zagen, en niet minder.
            document_tekst=artikel.doorzoekbare_tekst,
            document_url=artikel.link,
            bron=artikel.bron,
            extra_data={
                "categorie": "nieuws",
                "soort": "Nieuwsartikel",
                "publicatie": artikel.bron,
                # Voor een artikel dat het model niet kon beoordelen: het
                # watermerk is er voorbij, en hiermee vindt een latere ronde
                # de zoektermen terug (`_wachtenden`).
                "matched_terms": list(dict.fromkeys(zoekopdracht[i] for i in ids)),
            },
        )
