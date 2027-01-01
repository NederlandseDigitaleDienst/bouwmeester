"""Leest RSS-feeds van vakmedia die over de digitale overheid schrijven.

Waarom dit anders werkt dan `TkconvClient`, en waarom dat het ontwerp
bepaalt: tkconv doorzoekt de volledige tekst van kamerstukken aan de
serverkant, dus we sturen een zoekterm en krijgen de stukken terug waarin
die term ergens staat, bijlagen incluis. Een nieuws-RSS kent geen
zoekparameter. Je krijgt de laatste N artikelen en verder niets.

Gemeten op 23 september 2026:

| Feed                              | Items | Teaser | Volledige tekst |
|-----------------------------------|-------|--------|-----------------|
| binnenlandsbestuur.nl/feeds/...   | 150   | 345    | nee             |
| ibestuur.nl/feeds/articles.rss    | 150   | 131    | nee             |

Geen van beide draagt `content:encoded`, dus we zoeken in titel plus
teaser. Dat is een bewuste beperking: een artikel dat het onderwerp pas in
alinea vier noemt, vinden we niet. Voor nieuws is dat minder erg dan voor
kamerstukken, want een artikel gaat meestal over zijn kop, en het
alternatief (elke artikelpagina ophalen) zou 150 verzoeken per ronde
betekenen op een site die daar niet om gevraagd heeft.

De feeds staan los van de zoekopdracht, dus we halen ze één keer op en
matchen alle abonnementen ertegen. Eén verzoek per bron per ronde.
"""

import asyncio
import logging
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from ipaddress import ip_address

import httpx

logger = logging.getLogger(__name__)

USER_AGENT = (
    "bouwmeester-signalen/1.0 "
    "(+https://github.com/NederlandseDigitaleDienst; "
    "monitort publicaties over de digitale overheid)"
)

TIMEOUT = 20.0

# Een feed van 150 items met teasers is ongeveer 170 kB. Ruim daarboven
# gaan zitten vangt een bron die ineens volledige artikelen meestuurt,
# zonder een geheugenprobleem te worden.
MAX_FEED_BYTES = 8 * 1024 * 1024

_TAG = re.compile(r"<[^>]+>")
_CDATA = re.compile(r"<!\[CDATA\[(.*?)\]\]>", re.S)
_WS = re.compile(r"\s+")

# Wat we uit een artikelpagina knippen voordat we de tags weghalen. Zonder
# dit belanden navigatie, cookiemeldingen en de scripts in de tekst, en dan
# matcht een zoekterm op het menu in plaats van op het artikel.
_ROMMEL = re.compile(
    r"<(script|style|nav|header|footer|aside|form)\b.*?</\1>", re.S | re.I
)

# De container met de artikeltekst, per bron. Een <article>-tag is hier
# onbruikbaar: de pagina van iBestuur draagt er elf, waarvan tien
# teasers in de zijbalk. Een zoekterm zou dan matchen op een ander
# artikel dat toevallig in de zijbalk staat.
#
# Kan breken als de bron zijn HTML verandert. Daarom is dit een
# aanvulling en geen vervanging: valt de extractie weg, dan blijft de
# teaser over en werkt alles zoals voorheen.
_INHOUD_KLASSEN = (
    "c-content-blocks",  # iBestuur en Binnenlands Bestuur
    "article-content",
    "articleBody",
)

# Genoeg voor een lang achtergrondstuk, en een grens omdat deze tekst in
# de prompt belandt.
MAX_ARTIKEL_TEKENS = 40_000


@dataclass
class NieuwsItem:
    """Eén artikel uit een feed, al ontdaan van opmaak."""

    gid: str
    titel: str
    samenvatting: str
    link: str
    gepubliceerd: datetime | None
    bron: str
    # De tekst van de artikelpagina, als die is opgehaald. Leeg betekent
    # niet opgehaald of niet gelukt; dan valt alles terug op de teaser.
    volledige_tekst: str = ""

    @property
    def doorzoekbare_tekst(self) -> str:
        """Waar een zoekterm in gevonden mag worden.

        Titel, teaser en, als we hem hebben, de artikeltekst. Dat laatste
        is de reden dat de fetch bestaat: het artikel "Strategische inzet
        digitalisering" (iBestuur, 23 september 2026) noemt de NLDD pas in
        de body, en werd met alleen de teaser van 131 tekens gemist.
        """
        delen = [self.titel, self.samenvatting]
        if self.volledige_tekst:
            delen.append(self.volledige_tekst)
        return "\n".join(d for d in delen if d)


def _schoon(ruwe: str | None) -> str:
    """Haal CDATA, tags en dubbele witruimte weg."""
    if not ruwe:
        return ""
    tekst = _CDATA.sub(r"\1", ruwe)
    tekst = _TAG.sub(" ", tekst)
    tekst = (
        tekst.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", '"')
        .replace("&#039;", "'")
        .replace("&nbsp;", " ")
    )
    return _WS.sub(" ", tekst).strip()


def _veld(blok: str, naam: str) -> str:
    m = re.search(rf"<{naam}[^>]*>(.*?)</{naam}>", blok, re.S)
    return _schoon(m.group(1)) if m else ""


def artikeltekst(html: str) -> str:
    """Haal de leestekst uit een artikelpagina.

    Geeft een lege string terug als de inhoud niet te vinden is. Dat is
    geen fout maar een signaal aan de aanroeper om op de teaser terug te
    vallen: een scraper die stukloopt op een nieuwe opmaak mag geen
    artikelen laten verdwijnen.
    """
    if not html:
        return ""

    start = -1
    for klasse in _INHOUD_KLASSEN:
        start = html.find(klasse)
        if start != -1:
            break
    if start == -1:
        return ""

    # Vanaf de container tot het einde. Grof, maar de rommel eronder
    # (zijbalk, voettekst) wordt door `_ROMMEL` en de lengtegrens al
    # grotendeels weggenomen, en een sluitende tag vinden vraagt om een
    # echte parser voor winst die we hier niet nodig hebben.
    blok = html[start : start + MAX_ARTIKEL_TEKENS * 4]
    blok = _ROMMEL.sub(" ", blok)
    tekst = _TAG.sub(" ", blok)
    tekst = _schoon(tekst)
    return tekst[:MAX_ARTIKEL_TEKENS]


def _datum(ruwe: str) -> datetime | None:
    """RSS gebruikt RFC 822, Atom gebruikt ISO 8601."""
    if not ruwe:
        return None
    try:
        moment = parsedate_to_datetime(ruwe)
    except (TypeError, ValueError):
        try:
            moment = datetime.fromisoformat(ruwe.replace("Z", "+00:00"))
        except ValueError:
            return None
    # Zonder zone is een datum niet te vergelijken met het watermerk, en dan
    # valt de hele ronde om op dat ene artikel.
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


def parse_feed(xml: str, bron: str) -> list[NieuwsItem]:
    """Haal de items uit een RSS- of Atom-feed.

    Met de hand in plaats van met feedparser: het formaat is hier klein en
    voorspelbaar, en een afhankelijkheid erbij voor twee reguliere
    expressies is het niet waard. Valt een veld weg, dan slaan we het item
    over in plaats van een lege alert te maken.
    """
    items: list[NieuwsItem] = []
    blokken = re.findall(r"<item>(.*?)</item>", xml, re.S)
    atom = False
    if not blokken:
        blokken = re.findall(r"<entry[^>]*>(.*?)</entry>", xml, re.S)
        atom = True

    for blok in blokken:
        titel = _veld(blok, "title")
        if not titel:
            continue

        if atom:
            m = re.search(r'<link[^>]*href="([^"]+)"', blok)
            link = m.group(1) if m else ""
            samenvatting = _veld(blok, "summary") or _veld(blok, "content")
            datum = _datum(_veld(blok, "updated") or _veld(blok, "published"))
        else:
            link = _veld(blok, "link")
            samenvatting = _veld(blok, "description")
            datum = _datum(_veld(blok, "pubDate"))

        # De guid is de stabiele sleutel; niet elke feed heeft er een, en
        # dan is de link het beste alternatief.
        gid = _veld(blok, "guid") or link
        if not gid:
            continue

        items.append(
            NieuwsItem(
                gid=gid,
                titel=titel,
                samenvatting=samenvatting,
                link=link,
                gepubliceerd=datum,
                bron=bron,
            )
        )
    return items


async def _only_public_addresses(request: httpx.Request) -> None:
    """Refuse a page on our own network, where a link in a feed could point."""
    host, port = request.url.host, request.url.port or 443
    try:
        found = await asyncio.get_running_loop().getaddrinfo(host, port)
    except OSError:
        return  # The request itself says it better.
    if not all(ip_address(info[4][0].split("%")[0]).is_global for info in found):
        raise httpx.RequestError(f"{host} is geen openbaar adres", request=request)


class NieuwsClient:
    """Haalt feeds op, met conditional GET zodat een ronde niets kost.

    De ETags staan op moduleniveau bij de aanroeper (zie
    `NieuwsStrategy`), omdat de import-service elke ronde een verse client
    bouwt. Op de instantie zou de cache nooit raak zijn.
    """

    def __init__(self, etags: dict[str, str] | None = None) -> None:
        self._client: httpx.AsyncClient | None = None
        self._etags = etags if etags is not None else {}

    async def __aenter__(self) -> "NieuwsClient":
        self._client = httpx.AsyncClient(
            timeout=TIMEOUT,
            follow_redirects=True,
            headers={"User-Agent": USER_AGENT},
            # Also for every redirect: a feed names the pages we fetch.
            event_hooks={"request": [_only_public_addresses]},
        )
        return self

    async def __aexit__(self, *_exc: object) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    async def haal(self, url: str, bron: str) -> list[NieuwsItem]:
        """Eén feed. Een fout is geen uitzondering maar een lege lijst.

        Een bron die plat ligt mag de ronde van de andere bronnen niet
        meenemen, en al helemaal niet die van de kamerstukken.
        """
        if self._client is None:
            logger.error("NieuwsClient gebruikt buiten zijn context")
            return []

        headers = {}
        etag = self._etags.get(url)
        if etag:
            headers["If-None-Match"] = etag

        try:
            resp = await self._client.get(url, headers=headers)
        except httpx.HTTPError as exc:
            logger.warning("Feed %s onbereikbaar: %s", url, exc)
            return []

        if resp.status_code == 304:
            logger.debug("Feed %s ongewijzigd (304)", url)
            return []

        if resp.status_code != 200:
            logger.warning("Feed %s gaf status %d", url, resp.status_code)
            return []

        if len(resp.content) > MAX_FEED_BYTES:
            logger.warning(
                "Feed %s is %d bytes, boven de limiet", url, len(resp.content)
            )
            return []

        nieuwe_etag = resp.headers.get("ETag")
        if nieuwe_etag:
            self._etags[url] = nieuwe_etag

        return parse_feed(resp.text, bron)

    async def haal_artikel(self, url: str) -> str:
        """De leestekst van één artikelpagina, of leeg als dat niet lukt.

        Alleen voor artikelen die nieuw zijn sinds de vorige ronde, dus
        in de praktijk een handvol per ronde en niet de 150 uit de feed.

        Faalt zacht en met opzet: elke uitkomst waarin we de tekst niet
        krijgen levert een lege string op, en de aanroeper valt terug op
        de teaser. Een bron die zijn opmaak verandert of even plat ligt
        mag geen artikelen laten verdwijnen.
        """
        if self._client is None or not url:
            return ""

        try:
            resp = await self._client.get(url)
        except httpx.HTTPError as exc:
            logger.warning("Artikel %s onbereikbaar: %s", url, exc)
            return ""

        if resp.status_code != 200:
            logger.warning("Artikel %s gaf status %d", url, resp.status_code)
            return ""

        if len(resp.content) > MAX_FEED_BYTES:
            logger.warning("Artikel %s is ongebruikelijk groot, overgeslagen", url)
            return ""

        tekst = artikeltekst(resp.text)
        if not tekst:
            logger.info("Geen artikeltekst gevonden op %s, teaser blijft gelden", url)
        return tekst
