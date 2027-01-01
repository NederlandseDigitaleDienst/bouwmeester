"""Tests voor de soort-herkenning van kamerstukken.

Waarom dit ertoe doet: zonder het soort heet elk alert "Kamerstuk", en dan
ziet een agenda van een vergadering die over twee dagen is er hetzelfde uit
als een besluitenlijst van een vergadering die geweest is. Het eerste is
een kans om nog iets te doen, het tweede een vaststelling.

De soorten in deze tests zijn gemeten tegen de echte TK-API op 22 september
2026; de documentnummers zijn publieke kamerstukken.
"""

from datetime import date, timedelta

import httpx
import pytest

from bouwmeester.services.kamerstuk_soort import (
    CAT_BIJLAGE,
    CAT_BRIEF,
    CAT_DEBAT,
    CAT_EXTERN,
    CAT_OVERIG,
    CAT_VERGADERING_TERUG,
    CAT_VERGADERING_VOORUIT,
    CAT_VRAAG,
    CAT_WETGEVING,
    KamerstukContext,
    categorie_van,
    haal_context,
)


class TestCategorieVan:
    @pytest.mark.parametrize(
        ("soort", "verwacht"),
        [
            ("Schriftelijke vragen", CAT_VRAAG),
            ("Antwoord schriftelijke vragen", CAT_VRAAG),
            ("Lijst van vragen", CAT_VRAAG),
            ("Agenda procedurevergadering", CAT_VERGADERING_VOORUIT),
            ("Besluitenlijst procedurevergadering", CAT_VERGADERING_TERUG),
            ("Bijlage", CAT_BIJLAGE),
            ("Brief regering", CAT_BRIEF),
            ("Position paper", CAT_EXTERN),
            ("Memorie van toelichting", CAT_WETGEVING),
        ],
    )
    def test_bekende_soorten(self, soort, verwacht):
        assert categorie_van(soort) == verwacht

    @pytest.mark.parametrize(
        ("soort", "verwacht"),
        [
            # Woordelijke verslagen, apart van de besluitenlijst: hier
            # staat wat er gezegd is, niet wat er besloten is.
            ("Stenogram", CAT_DEBAT),
            ("Verslag van een commissiedebat", CAT_DEBAT),
            ("Verslag van een algemeen overleg", CAT_DEBAT),
            ("Verslag van een wetgevingsoverleg", CAT_DEBAT),
            ("Mondelinge vragen", CAT_DEBAT),
            # Vooraf: hier is nog iets mee te doen.
            ("Convocatie commissieactiviteit", CAT_VERGADERING_VOORUIT),
            ("Convocatie inbreng", CAT_VERGADERING_VOORUIT),
            ("Agenda plenaire vergadering", CAT_VERGADERING_VOORUIT),
            ("Brief commissie aan bewindspersoon", CAT_BRIEF),
            ("Advies Afdeling advisering Raad van State", CAT_EXTERN),
            ("Rapport Algemene Rekenkamer", CAT_EXTERN),
            ("Motie (gewijzigd/nader)", CAT_WETGEVING),
            ("Nota van wijziging", CAT_WETGEVING),
        ],
    )
    def test_soorten_die_eerst_overig_waren(self, soort, verwacht):
        """Gemeten tegen de API op 1 oktober 2026.

        Deze stukken kwamen altijd al binnen (een onbekend soort valt in
        `overig` en wordt gewoon gepost), maar zonder label en zonder
        gerichte instructie aan het model. Stenogram en convocatie zijn met
        samen ruim 57.000 stukken de twee grootste soorten die we nog niet
        benoemden.
        """
        assert categorie_van(soort) == verwacht

    def test_elke_categorie_heeft_een_eigen_instructie(self):
        """Anders valt een nieuwe categorie stil terug op de generieke.

        De instructie stuurt de samenvatting én de relevantiescore, en de
        score beslist via de drempel of er een bericht komt. Een categorie
        zonder eigen tekst krijgt "het soort van dit stuk is niet
        vastgesteld" en daarmee precies de duiding die we net hebben
        toegevoegd weer kwijt.
        """
        from bouwmeester.services.kamerstuk_soort import CATEGORIE_PRESENTATIE
        from bouwmeester.services.llm.prompts import _CATEGORIE_CONTEXT

        zonder = sorted(set(CATEGORIE_PRESENTATIE) - set(_CATEGORIE_CONTEXT))
        assert zonder == [], f"categorieën zonder instructie: {zonder}"

    def test_de_debat_instructie_dekt_de_drie_valkuilen(self):
        """De tekst zelf, niet alleen dat er een sleutel is.

        Elk van deze drie dekt een gemeten risico af. Het model krijgt een
        passage en niet het hele verslag, dus de sprekersaanduiding kan
        buiten beeld vallen; een stenogram is ongecorrigeerd, dus een
        uitspraak is geen beleid; en een derde van de stenogrammen is een
        regeling van werkzaamheden of een stemming, waar helemaal geen
        citaat in staat.
        """
        from bouwmeester.services.llm.prompts import _CATEGORIE_CONTEXT

        tekst = _CATEGORIE_CONTEXT["debat"]

        assert "PASSAGE" in tekst
        assert "Verzin geen naam" in tekst
        assert "ONGECORRIGEERD" in tekst
        assert "regeling van werkzaamheden" in tekst.lower()

    def test_de_convocatie_instructie_noemt_de_stukkenlijst(self):
        """Een term die alleen in een geagendeerd stuk valt is geen onderwerp."""
        from bouwmeester.services.llm.prompts import _CATEGORIE_CONTEXT

        assert "CONVOCATIE" in _CATEGORIE_CONTEXT["vergadering_vooruit"]
        assert "geagendeerd" in _CATEGORIE_CONTEXT["vergadering_vooruit"]

    def test_elke_categorie_ziet_er_anders_uit(self):
        """Teken én kleur samen moeten onderscheidend zijn.

        In `format_inhaalslag` wordt alleen de emoji gerenderd, zonder
        label en zonder kleur. Twee categorieën met hetzelfde teken zijn
        daar dus niet uit elkaar te houden, en dat is precies de lijst
        waar iemand na een nieuwe zoekterm overheen scant.
        """
        from bouwmeester.services.kamerstuk_soort import CATEGORIE_PRESENTATIE

        tekens = [p["teken"] for p in CATEGORIE_PRESENTATIE.values()]
        dubbel = {t for t in tekens if tekens.count(t) > 1}
        assert dubbel == set(), f"categorieën met hetzelfde teken: {dubbel}"

    def test_een_debatverslag_is_geen_besluitenlijst(self):
        """Het verschil waar deze categorie voor bestaat.

        Een besluitenlijst zegt wat er is besloten; een verslag zegt wat
        er is gezegd, door wie. Dat vraagt een andere samenvatting, en
        daarom krijgt het model er een andere instructie bij.
        """
        assert categorie_van("Besluitenlijst procedurevergadering") == (
            CAT_VERGADERING_TERUG
        )
        assert categorie_van("Verslag van een commissiedebat") == CAT_DEBAT

    def test_een_onbenoemd_verslag_valt_terug_op_debat(self):
        """Het vangnet moet hetzelfde zeggen als de tabel.

        "Verslag van een werkbezoek" en "Verslag van een politieke dialoog"
        staan niet in de tabel. Zonder deze terugval zouden ze op
        `vergadering_terug` uitkomen en de instructie krijgen om te zeggen
        welk besluit is genomen, terwijl het beschrijvende verslagen zijn.
        Dat gold tot deze wijziging ook voor elke soort die de TK hernoemt.
        """
        assert categorie_van("Verslag van een werkbezoek") == CAT_DEBAT
        assert categorie_van("Verslag van een politieke dialoog") == CAT_DEBAT

    def test_een_besluitenlijst_blijft_een_besluitenlijst(self):
        """De terugval hierboven mag die van de besluitenlijst niet opeten."""
        assert categorie_van("Besluitenlijst strategische procedurevergadering") == (
            CAT_VERGADERING_TERUG
        )

    def test_herziene_agenda_valt_terug_op_de_kern(self):
        # Commissies formuleren dit per gelegenheid net anders.
        assert (
            categorie_van("Tweede herziene agenda procedurevergadering")
            == CAT_VERGADERING_VOORUIT
        )

    def test_onbekend_soort_wordt_overig_niet_weggegooid(self):
        # Een breed vangnet mag een stuk niet verzwijgen omdat we het label
        # niet kennen; de TK-API krijgt er soorten bij.
        assert categorie_van("Iets wat in 2030 wordt bedacht") == CAT_OVERIG

    def test_geen_soort(self):
        assert categorie_van(None) == CAT_OVERIG


class TestPresentatie:
    def test_elke_categorie_heeft_een_vorm(self):
        for cat in (
            CAT_VRAAG,
            CAT_VERGADERING_VOORUIT,
            CAT_VERGADERING_TERUG,
            CAT_BIJLAGE,
            CAT_BRIEF,
            CAT_EXTERN,
            CAT_WETGEVING,
            CAT_OVERIG,
        ):
            p = KamerstukContext(categorie=cat).presentatie
            assert p["emoji"] and p["label"] and p["kleur"].startswith("#")

    def test_soorten_krijgen_verschillende_kleuren(self):
        vraag = KamerstukContext(categorie=CAT_VRAAG).presentatie
        agenda = KamerstukContext(categorie=CAT_VERGADERING_VOORUIT).presentatie
        assert vraag["kleur"] != agenda["kleur"]


def _api(payload: dict):
    """httpx-client die één vaste TK-API-respons teruggeeft."""

    def handler(request):
        return httpx.Response(200, json=payload)

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


class TestHaalContext:
    @pytest.mark.asyncio
    async def test_kamervraag_met_termijn(self):
        async with _api(
            {
                "value": [
                    {
                        "DocumentNummer": "2026D44063",
                        "Soort": "Schriftelijke vragen",
                        "Zaak": [
                            {
                                "Nummer": "2026Z19034",
                                "Termijn": "2026-10-15T00:00:00Z",
                                "Afgedaan": False,
                            }
                        ],
                    }
                ]
            }
        ) as c:
            ctx = await haal_context("2026D44063", c)

        assert ctx.categorie == CAT_VRAAG
        assert ctx.termijn == date(2026, 10, 15)
        assert ctx.afgedaan is False
        assert ctx.zaak_nummer == "2026Z19034"

    @pytest.mark.asyncio
    async def test_bijlage_weet_waar_hij_bij_hoort(self):
        async with _api(
            {
                "value": [
                    {
                        "DocumentNummer": "2026D45065",
                        "Soort": "Bijlage",
                        "BronDocument": [
                            {
                                "DocumentNummer": "2026D45064",
                                "Onderwerp": "Strategische inzet digitalisering",
                            }
                        ],
                    }
                ]
            }
        ) as c:
            ctx = await haal_context("2026D45065", c)

        assert ctx.categorie == CAT_BIJLAGE
        assert ctx.bijlage_bij_nummer == "2026D45064"
        assert "Strategische inzet" in ctx.bijlage_bij_onderwerp

    @pytest.mark.asyncio
    async def test_agenda_in_het_verleden_is_geen_vooruitblik_meer(self):
        """Een agenda van vorige week is een verslag, geen kans.

        Het onderscheid zit in de datum, niet in het soort: dezelfde
        `Agenda procedurevergadering` is vooruitkijkend zolang de
        vergadering nog moet komen.
        """
        gisteren = (date.today() - timedelta(days=1)).isoformat()
        async with _api(
            {
                "value": [
                    {
                        "DocumentNummer": "2026D00001",
                        "Soort": "Agenda procedurevergadering",
                        "Activiteit": [
                            {"Soort": "Procedurevergadering", "Datum": gisteren}
                        ],
                    }
                ]
            }
        ) as c:
            ctx = await haal_context("2026D00001", c)

        assert ctx.categorie == CAT_VERGADERING_TERUG

    @pytest.mark.asyncio
    async def test_een_convocatie_onthoudt_welke_vergadering_het_is(self):
        """Het activiteit-Id draagt de koppeling naar de vergadering zelf.

        Een convocatie kondigt een debat aan dat weken later pas is: de
        mediaan is 20,5 dagen, gemeten over 80 convocaties. Op dat moment
        bestaat er nog geen debat om naar te wijzen, alleen deze activiteit.
        Zonder het Id is de vergadering op de dag zelf niet meer terug te
        vinden, want het onderwerp alleen is geen sleutel.

        De payload is de vorm die de TK-API werkelijk teruggeeft, gemeten op
        1 oktober 2026 tegen convocatie 2026D47426.
        """
        async with _api(
            {
                "value": [
                    {
                        "DocumentNummer": "2026D47426",
                        "Soort": "Convocatie commissieactiviteit",
                        "Activiteit": [
                            {
                                "Id": "1a1d9338-c763-43e0-b50e-2eb9c85a7fd2",
                                "Nummer": "2026A06386",
                                "Soort": "Commissiedebat",
                                "Onderwerp": "Digitaliserende overheid",
                                "Datum": "2026-10-07T14:00:00+02:00",
                                "Status": "Gepland",
                            }
                        ],
                    }
                ]
            }
        ) as c:
            ctx = await haal_context("2026D47426", c)

        assert ctx.activiteit_id == "1a1d9338-c763-43e0-b50e-2eb9c85a7fd2"
        assert ctx.activiteit_status == "Gepland"
        # En het moet de database halen, niet alleen het object.
        assert ctx.as_extra_data()["activiteit_id"] == (
            "1a1d9338-c763-43e0-b50e-2eb9c85a7fd2"
        )

    @pytest.mark.asyncio
    async def test_de_api_wordt_ook_om_het_id_gevraagd(self):
        """Anders stuurt de API het veld niet mee en blijft het stil leeg.

        Dit is een OData-`$select`: wat er niet in staat, komt niet terug. De
        test hierboven zou dan nog steeds slagen, want die voert de respons
        zelf aan.
        """
        gezien: dict = {}

        def handler(request):
            gezien["expand"] = request.url.params.get("$expand", "")
            return httpx.Response(200, json={"value": []})

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
            await haal_context("2026D00004", c)

        assert "Activiteit($select=" in gezien["expand"]
        activiteit = gezien["expand"].split("Activiteit($select=")[1]
        assert "Id" in activiteit.split(",")
        assert "Status" in activiteit.rstrip(")").split(",")

    @pytest.mark.asyncio
    async def test_een_stuk_zonder_activiteit_houdt_lege_velden(self):
        """De meeste kamerstukken hangen aan geen enkele vergadering."""
        async with _api(
            {"value": [{"DocumentNummer": "2026D00003", "Soort": "Brief regering"}]}
        ) as c:
            ctx = await haal_context("2026D00003", c)

        assert ctx.activiteit_id is None
        assert ctx.activiteit_status is None

    @pytest.mark.asyncio
    async def test_verstreken_inbrengdatum_wordt_geen_verslag(self):
        """Een convocatie inbreng is geen vergadering en krijgt er geen.

        De degradatie hierboven zou hem op `vergadering_terug` zetten, en
        dan krijgt het model de opdracht te zeggen welk besluit is genomen.
        Een convocatie inbreng bevat geen besluiten: het is de aankondiging
        van een datum waarop fracties hun inbreng leveren.
        """
        gisteren = (date.today() - timedelta(days=1)).isoformat()
        async with _api(
            {
                "value": [
                    {
                        "DocumentNummer": "2026D00002",
                        "Soort": "Convocatie inbreng",
                        "Activiteit": [{"Soort": "Inbreng", "Datum": gisteren}],
                    }
                ]
            }
        ) as c:
            ctx = await haal_context("2026D00002", c)

        assert ctx.categorie == CAT_VERGADERING_VOORUIT

    @pytest.mark.asyncio
    async def test_agenda_in_de_toekomst_blijft_vooruitblik(self):
        morgen = (date.today() + timedelta(days=1)).isoformat()
        async with _api(
            {
                "value": [
                    {
                        "DocumentNummer": "2026D00002",
                        "Soort": "Agenda procedurevergadering",
                        "Activiteit": [
                            {"Soort": "Procedurevergadering", "Datum": morgen}
                        ],
                    }
                ]
            }
        ) as c:
            ctx = await haal_context("2026D00002", c)

        assert ctx.categorie == CAT_VERGADERING_VOORUIT

    @pytest.mark.asyncio
    async def test_onbekend_document_faalt_zacht(self):
        async with _api({"value": []}) as c:
            ctx = await haal_context("2026D99999", c)
        # Geen context is geen reden om het alert te laten vallen.
        assert ctx.categorie == CAT_OVERIG
        assert ctx.soort is None

    @pytest.mark.asyncio
    async def test_api_storing_faalt_zacht(self):
        def handler(request):
            return httpx.Response(503, text="tijdelijk onbereikbaar")

        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
            ctx = await haal_context("2026D44063", c)

        assert ctx.categorie == CAT_OVERIG

    @pytest.mark.asyncio
    async def test_as_extra_data_is_json_serialiseerbaar(self):
        import json

        ctx = KamerstukContext(
            soort="Schriftelijke vragen",
            categorie=CAT_VRAAG,
            termijn=date(2026, 10, 15),
            activiteit_datum=date(2026, 9, 24),
        )
        # extra_data gaat als JSON de database in; datums moeten strings zijn.
        json.dumps(ctx.as_extra_data())
        assert ctx.as_extra_data()["termijn"] == "2026-10-15"
