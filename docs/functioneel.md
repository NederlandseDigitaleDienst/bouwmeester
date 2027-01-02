# Functionele handleiding

Deze handleiding beschrijft hoe Bouwmeester werkt vanuit het perspectief van de gebruiker.

## Modules

Bouwmeester bestaat uit de volgende hoofdmodules:

| Module | Beschrijving |
|---|---|
| **Inbox** | Wat je te doen hebt en wat er nieuw is |
| **Beleid** | De beleidsgrafiek: onderwerpen, verbindingen en visualisatie |
| **Taken** | Taakbeheer gekoppeld aan onderwerpen |
| **Organisatie** | Organisatiestructuur en personeelsbeheer |
| **Kamer** | Kamerstukken beoordelen en debatten volgen, als twee weergaven |
| **Zoeken** | Zoeken over alle entiteiten, met het vergrootglas in de kop of de toets `/` |
| **Beheer** | Wat op een besluit wacht, toegang, instellingen en het auditlog |

## Beleid

Beleid is de kern van Bouwmeester: onderwerpen, zoals een dossier, een doel of een maatregel, en de verbindingen ertussen.

### Onderwerpen aanmaken

1. Klik op **Toevoegen** in het overzicht
2. Kies een type (Dossier, Doel, Instrument, etc.)
3. Vul de titel en beschrijving in
4. Stel de status in (standaard: Actief)
5. Voeg eventueel tags toe voor categorisering

### Verbindingen leggen

1. Open een onderwerp in de detailweergave
2. Klik op **Verbinding toevoegen**
3. Kies het type verbinding (bijv. "Draagt bij aan", "Implementeert")
4. Kies het onderwerp waarmee je verbindt
5. Voeg optioneel een beschrijving toe

### Grafiekweergave

De grafiekweergave toont onderwerpen als gekleurde blokken en verbindingen als pijlen. Elke kleur correspondeert met een type:

- Blauw = Dossier
- Groen = Doel
- Paars = Instrument
- Rood = Probleem
- Cyaan = Maatregel

Je kunt inzoomen op een specifiek onderwerp om de directe buren te zien, of de diepte vergroten om een breder netwerk te bekijken.

### Tags

Tags zijn hiërarchische labels die aan onderwerpen gekoppeld kunnen worden. Ze helpen bij het categoriseren en filteren van het beleid. Tags kunnen subtags hebben voor fijnmazige classificatie.

## Stakeholders

Personen kunnen als betrokkene aan onderwerpen gekoppeld worden met een van drie rollen:

| Rol | Beschrijving |
|---|---|
| **Eigenaar** | Verantwoordelijk voor het onderwerp |
| **Betrokken** | Actief betrokken bij het beleidsveld |
| **Adviseur** | Adviseert over het beleidsveld |

Stakeholders ontvangen meldingen wanneer hun onderwerpen worden gewijzigd.

## Taken

Taken zijn actiepunten bij een onderwerp, casus of onderzoeksvraag. Het scherm begint met **Mijn taken**: wat op jouw naam staat en nog niet af is, met bovenaan wat te laat is. Onder **Alle taken** staan die van iedereen; zoeken kan op titel en op naam. Onder **Per eenheid** zie je wie in een eenheid welke taken heeft, en verdeel je taken die nog van niemand zijn.

### Taak aanmaken

1. Open een onderwerp in de detailweergave
2. Klik op **Taak toevoegen**
3. Vul titel en beschrijving in
4. Kies prioriteit: Kritiek, Hoog, Normaal of Laag
5. Wijs een verantwoordelijke toe
6. Stel eventueel een deadline in

### Taakstatussen

```mermaid
graph LR
    O[Open] --> IP[In uitvoering]
    IP --> D[Afgerond]
    O --> C[Geannuleerd]
    IP --> C
```

- **Open** - Taak is aangemaakt maar nog niet opgepakt
- **In uitvoering** - Er wordt actief aan gewerkt
- **Afgerond** - Taak is voltooid
- **Geannuleerd** - Taak is niet meer relevant

### Subtaken

Taken kunnen subtaken bevatten voor het opsplitsen van complexe werkzaamheden. Subtaken erven de koppeling met het bovenliggende onderwerp.

## Organisatie

De organisatiemodule beheert de structuur van de organisatie.

### Hiërarchie

De organisatiestructuur volgt de standaard rijksoverheidsindeling:

```mermaid
graph TD
    M[Ministerie] --> DG[Directoraat-Generaal]
    DG --> D[Directie]
    D --> A[Afdeling]
    A --> T[Team]
```

Elk niveau kan een of meer **leidinggevenden** hebben, met gelijke rechten, en bevat **personen** die daar geplaatst zijn.

### Personen

Personen kunnen medewerkers of **agents** (geautomatiseerde systemen) zijn. Elke persoon heeft:

- Naam en contactgegevens
- Functie
- Werkt bij: de eenheid waar iemand elke dag werkt, met een eerste en eventueel een laatste dag. Dat kunnen er meer zijn
- In dienst bij: de organisatie die het salaris betaalt. Meestal is dat de organisatie waar de eenheid onder valt, en dan volgt het vanzelf. Is het een andere, dan staat erbij hoe iemand hier werkt: op opdracht, gedetacheerd, ingehuurd of extern. Elke werkgever heeft op alle schermen en op de orgplaat dezelfde kleur, altijd met de naam erbij. De werkgever geeft geen rechten bij de werkgever. Bij de werkgever staat deze persoon onder "In dienst, werkt elders", en de boom telt deze mensen apart: "10 personen · nog 43 in dienst die elders werken". Een directie, dienst of team is nooit werkgever: dat is het ministerie, het agentschap of een andere organisatie erboven

### Wie elkaar ziet

Een systeembeheerder zet bij een eenheid het smoelenboek aan: Beheer › Organisatie › Eenheden, kies de eenheid. Iedereen in die eenheid en de teams eronder doet dan mee. Andere eenheden en samenwerkingsverbanden waarvan de mensen elkaar kennen, kunnen erbij. Die groep heet in de toestemmingstekst bij de foto en in de code een kring. Wie meedoet, krijgt:

- het smoelenboek;
- de organisatieboom ingekort tot de eenheden die meedoen en de organisaties waar je zelf bij hoort (waar je werkt en wie je werkgever is), met boven de boom *Toon de hele overheid*;
- in de onboarding de stap *Naam en foto*. Wordt je team goedgekeurd terwijl je al bezig bent, dan staat de vraag in een balk bovenaan en blijft je werk staan.

Beëindigde plaatsingen in een eenheid met een smoelenboek ziet alleen wie daar zelf in staat.

Wie al langer in Bouwmeester werkt, krijgt één keer de stap *Klopt dit nog?*: je functie, te kiezen of zelf te typen, en wie je leidinggevende is. Klopt de leidinggevende niet, dan geef je dat door en past een beheerder het aan.

### Bouwmeester op je telefoon

Je kunt Bouwmeester als app op je telefoon zetten. De onboarding raadt dat aan, met een knop waar de browser dat kan en anders een korte uitleg. Het is niet verplicht. Bouwmeester onthoudt per persoon alleen de laatste dag waarop de app op een telefoon is geopend, zodat de vraag niet terugkomt. Die dag zie je zelf bij Instellingen en zien systeembeheerders bij Beheer. Na 90 dagen zonder gebruik wordt hij gewist.

### Smoelenboek en foto

Organisatie heeft vier weergaven: eenheden, mensen, samenwerking en de orgplaat. De keuze staat bovenaan en toont alleen wat je mag zien. Op de computer gaat de gekozen eenheid mee van Eenheden naar Mensen en de orgplaat, en terug. Een klik op een vak van de orgplaat opent die eenheid.

Eenheden en Mensen beginnen allebei met de organisaties waar je zelf bij hoort: waar je werkt en waar je in dienst bent. Boven de lijst staat waarom je juist die ziet. *Toon de hele overheid* toont iedereen, met dezelfde filters en in dezelfde weergave. Zoek je iets wat daar niet staat, dan zoekt Bouwmeester vanzelf verder in de rest. Met de knop rechts kies je tussen smoelenboek en lijst. Wie in een smoelenboek staat, begint met gezichten, anderen met de lijst. Een samenwerkingsverband opent als venster, met zijn leden erin.

Een foto is niet verplicht. Wie er een plaatst, geeft toestemming met een tekst die zegt wie de foto ziet: de collega's in de kringen waar je nu in zit, met de eenheden en samenwerkingsverbanden die erbij horen. Komt er een eenheid of samenwerkingsverband bij de kring, of kom je zelf in een andere kring, dan vraagt Bouwmeester opnieuw om toestemming. Tot die tijd zien de nieuwe mensen je foto niet. Wie hem al zag, blijft hem zien. Een nieuw team onder een eenheid die al in de tekst stond, valt onder je eerdere toestemming.

- Wie zonder foto verdergaat, ziet in het smoelenboek één herinnering. Sluit je die, of koos je eerder *Niet meer tonen*, dan vraagt Bouwmeester er niet meer om.
- De foto wordt bij het plaatsen opnieuw opgeslagen als vierkante WebP van 512 pixels. Daarbij verdwijnen de metagegevens van de camera, zoals locatie.
- Iemand buiten de kring krijgt dezelfde 404 als bij een persoon zonder foto.
- Verwijderen kan altijd, in Instellingen. De foto is dan meteen van de server weg. Een browser die hem al had, kan hem nog tot vijf minuten tonen.
- Een systeembeheerder kan een foto verwijderen. Dat komt in de auditlog.

Op een orgplaat staat je naam. Daar vraagt Bouwmeester geen toestemming voor, want naam en rol zijn nodig om samen te werken. Je kunt wel kiezen voor *alleen mijn rol tonen*: de plaat laat dan je rol zien zonder naam.

### Orgplaat

De orgplaat tekent de organisatie zoals een mens hem uitlegt, met de lijnen voor opdracht, geld en sturing. De plaat bewaart alleen de indeling, de lijnen en de bijschriften. Teams, mensen en rollen komen uit de organisatie, zie *De plaat volgt de organisatie*.

- Een gedateerde plaat laat de stand op een peildatum zien. Een nieuwe plaat maakt een bewerker met *Nieuwe gedateerde plaat* achter de drie puntjes. Die begint als kopie van de nieuwste, en die nieuwste wordt dan bevroren, met de teams en mensen van dat moment. Een bevroren plaat kan alleen een systeembeheerder nog corrigeren, met een notitie die in de auditlog komt.
- Een scenario is een voorstel voor later en wordt niet bevroren.
- Bewerken gaat via de rol *orgplaat_bewerker*. Bekijken kan wie de rol *orgplaat_lezer* heeft, en iedereen die geplaatst is in een eenheid die een systeembeheerder kiest met *Wie de orgplaten ziet*, achter de drie puntjes van de orgplaat, met alle teams eronder. Wie erbij komt ziet de platen meteen, wie vertrekt niet meer.
- Bewerken gaat op de plaat zelf, met de knop *Bewerken*. Klik een vak om het te kiezen en sleep om het te verplaatsen; wat erin staat, gaat mee. Rechts wijzig je teksten en lijnen, en kies je waar een vak voor staat. Wat uit de organisatie komt, wijzig je daar; een knop brengt je erheen.
- Elke opslag bewaart een versie, met wat er veranderde als je dat invult. Onder *Geschiedenis* in de editor bekijk je een eerdere versie; opslaan zet de plaat ernaar terug, als nieuwe versie.

#### De plaat volgt de organisatie

De nieuwste plaat is een tekening van de organisatie zoals die nu is. Je wijzigt alleen de organisatie, de plaat gaat vanzelf mee:

- Een vak staat voor een eenheid of een samenwerkingsverband. Bouwmeester herkent het aan de naam, de afkorting en het vak eromheen. Lukt dat niet, kies het dan in de editor bij *Staat voor*. Een idee of een product dat geen team is, blijft alleen getekend.
- Wie in een team geplaatst is, staat in het vak van dat team. Wie vertrekt, verdwijnt eruit. De rol is de functie bij de plaatsing. Is die leeg, dan geldt de rol op de plaat. Wie in een team zit en ook in de eenheid erboven, staat alleen bij het team, met de rol erbij. Dat geldt ook voor wie de eenheid leidt.
- Wie een rol heeft, staat groot op één plek en verder klein. Bij een groep teams staat wie leidt naast de titel, in een team boven de leden. Grote namen in een nieuw vak staan op achternaam, met wie leidt voorop.
- De kleur van de stip is de werkgever van de plaatsing ("In dienst bij"). Is die niet bekend, dan blijft de kleur zoals getekend.
- Past de naam van een eenheid niet in het vak, dan staat de afkorting er, als die is ingevuld.
- Een nieuw team in de kring krijgt een eigen vak op een vrije plek. Is er geen ruimte, dan groeit alleen het vak eromheen en schuift op wat eronder staat. Sleep het in de editor naar waar je het wilt hebben.
- Wie een team leidt, staat groot met de rol erbij. In een nieuw vak staat iedereen met een rol groot; in een vak waar de anderen klein staan, komt een nieuw lid er klein bij. Klein staat iemand met de voornaam. Heten twee mensen hetzelfde, dan staat er een initiaal bij.
- Een naam die nog niet in de organisatie voorkomt, blijft los op de plaat staan tot die persoon erin staat.

Dit geldt voor de kring die bij de plaat hoort. Een systeembeheerder kiest die in de editor bij *Volgt de organisatie van*. Zonder keuze blijft de plaat zoals hij getekend is. Oudere platen en scenario's veranderen niet mee.

### Mattermost bij een eenheid

Bij een eenheid of samenwerkingsverband leg je vast in welk Mattermost-team en welke kanalen de mensen horen. Wie geplaatst wordt, lid wordt of Mattermost koppelt, komt er vanzelf in. Niemand wordt automatisch verwijderd. Hangt een samenwerkingsverband aan Mattermost of aan een kring, dan voegt alleen een lid of een systeembeheerder er mensen aan toe.

Bij een eenheid doet een leidinggevende van die eenheid (of daarboven) dit. Je koppelt alleen teams en privékanalen waar je zelf in zit; een systeembeheerder kan ze allemaal koppelen.

De bot moet daarvoor in het team mensen mogen toevoegen en zelf in het kanaal zitten. Zonder koppeling zoekt Bouwmeester de Mattermost-gebruiker op het geverifieerde e-mailadres. Dat gebeurt alleen als ook het adres in Mattermost te vertrouwen is: het account komt van single sign-on, de server verifieert e-mailadressen, of lokaal aanmelden en inloggen staan er helemaal uit. Anders koppelt iemand zelf met de code. In het bewerkvenster van een persoon staat *Mattermost bijwerken* om het met de hand te doen.

### De assistent in Mattermost

Dit werkt vanzelf zodra Mattermost en VLAM zijn ingesteld. Een beheerder zet het uit bij Beheer, met `MATTERMOST_ASSISTENT_ENABLED` op `false`. Wie zijn account heeft gekoppeld, stelt zijn vraag in een privébericht aan de bot. De assistent zoekt op wat diegene zelf in Bouwmeester mag zien. Een wijziging staat als kaartje klaar en gebeurt pas na een vinkje van de vrager zelf. Het kaartje blijft 24 uur geldig.

- Antwoorden staan alleen in het privébericht. Vraag je de bot iets in het kanaal van een casus, dan krijg je daar de melding dat het antwoord privé komt. De assistent weet dan om welke casus het gaat, als je die mag zien, en leest de draad mee. *Maak hier een taak van* werkt dus. In het kanaal van een initiatief of lead antwoordt de bot ter plekke, zie hieronder.
- Toegang wijzigen, publiceren, versturen en verwijderen kan alleen in Bouwmeester zelf.
- Je moet de afgelopen 30 dagen in Bouwmeester zijn geweest. Vertrekt iemand, dan houdt het hier dus ook op.
- Bestanden leest de assistent hier niet. Met *nieuw* begin je een nieuw gesprek.
- Vragen en antwoorden staan ook op de Mattermost-server.

### De bot in een kanaal

Hoort een kanaal bij een initiatief of een lead, dan doet de bot daar mee zodra je hem noemt. Hij leest de hele draad, ook mails, presentaties en (als het taalmodel dat kan) schermafbeeldingen. Daarna zoekt hij op wat er al is en doet hij meteen wat je vraagt: een lead maken of bijwerken, een notitie toevoegen, een volgende actie zetten. Onder zijn antwoord staat wat er gebeurde, met een link.

- Klopt het niet, zeg dat dan gewoon. Hij past zijn eerdere antwoord aan. Met ↩️ onder het antwoord draai je terug wat hij voor jou deed.
- Je hoeft hem in dezelfde draad drie dagen lang niet opnieuw te noemen.
- Verwijderen, samenvoegen en publiceren doet hij hier niet. Dat blijft in de app.
- Iedereen in het kanaal leest mee. Daarom laat hij alleen leads van dit initiatief zien, en notities en contactpersonen alleen als iedereen in het kanaal die mag zien. De rest van je vragen beantwoordt hij in een privébericht.
- Zonder gekoppeld account legt hij je bericht voor als mogelijke lead, zoals voorheen.

## Waar een initiatief aan werkt

Op de tab **Beleid** van een initiatief staat aan welke onderwerpen jullie werken. Een probleem of beleidsoptie verken je, een maatregel of instrument voer je uit. Het doel erachter staat erbij; dat volgt uit de verbindingen in Beleid. In het venster van een onderwerp zie je wie eraan werkt en de weg van probleem naar doel.

Daaronder staat **Nieuw uit de Kamer**: de Kamerstukken van de laatste drie maanden voor jullie, met bij elk waarom het er staat. Het past bij een onderwerp waar jullie aan werken, of het is gevonden op een zoekterm. Stukken die een zoekterm alleen terloops noemen, staan niet in de lijst maar zijn met één klik op te vragen. Hoort het er niet bij, dan haal je het met het kruisje van deze lijst. Bij Kamer blijft het staan.

De zoektermen, de uitleg voor de beoordeling en de Mattermost-kanalen staan op de tab **Instellingen**.

## Kamerstukken

Kamerstukken is een weergave van **Kamer**, naast Debatten. Bouwmeester importeert parlementaire items en koppelt ze aan onderwerpen bij Beleid. Het scherm begint met wat de laatste 30 dagen binnenkwam en nog niemand oppakte; met het filter **Status** zie je de rest.

### Soorten parlementaire items

| Type | Beschrijving |
|---|---|
| Motie | Verzoek van de Kamer aan de regering |
| Kamervraag | Schriftelijke vraag aan een minister |
| Toezegging | Belofte van een minister aan de Kamer |
| Amendement | Wijzigingsvoorstel op een wetsvoorstel |
| Commissiedebat | Debat in een Kamercommissie |
| Schriftelijk Overleg | Schriftelijke gedachtewisseling met de Kamer |

### Beoordelingsproces

```mermaid
graph LR
    IW[In wachtrij] --> N[Nieuw]
    IW --> BS[Niet voor ons]
    N --> O[Opgepakt]
    N -->|na 30 dagen| NO[Niet opgepakt]
    NO --> O
    O --> B[Beoordeeld]
    N --> A[Afgewezen]
```

1. Kamerstukken komen vanzelf binnen. Het systeem stelt verbindingen voor met bestaande onderwerpen. Past een stuk nergens bij, dan krijgt het status **Niet voor ons**.
2. Wat binnenkomt is **Nieuw**. Niemand hoeft die lijst leeg te maken, en er komt geen taak bij.
3. Wil je er iets mee, kies dan **Pak op**, of zet bij *Verantwoordelijke* een ander neer. Dan pas komt er een taak, op naam van die persoon.
4. Wie het oppakt, bekijkt de voorgestelde verbindingen (**goedkeuren** of **afwijzen**), kiest een eigenaar en rondt de beoordeling af. Daarmee is ook de taak klaar. Het stuk heet dan **Beoordeeld**.
5. Met **Niet relevant** wijs je een stuk af, met of zonder het eerst op te pakken.
6. Pakt niemand een stuk op, dan gaat het na 30 dagen vanzelf uit de lijst met nieuwe stukken. Het staat dan onder **Niet opgepakt**, je vindt het met zoeken en je kunt het alsnog oppakken.

## Inbox

Na het openen van Bouwmeester zie je eerst wat er voor jou te doen is.

**Te doen** is alles wat iets van je vraagt: je open taken, leads op jouw naam met een volgende actie die te laat is of binnen een week valt, en onderzoeksvragen op jouw naam. Wie leidinggeeft of beheert, ziet bovenaan ook wat op een besluit wacht, zoals teamverzoeken, toegangsverzoeken en taken zonder eenheid. Tik op een regel en je komt waar je het afhandelt; een taak vink je hier meteen af. Iets verdwijnt pas als het klaar is, ook als een ander het deed.

**Meldingen** is alleen wat nieuw is:

- Taaktoewijzingen en deadlines
- Wijzigingen aan onderwerpen waarvan je stakeholder bent
- Nieuwe parlementaire items
- Directe berichten en vermeldingen
- Verzoeken tot vervanging bij afwezigheid

Wat je opent, is daarna weg uit de lijst. Met het kruisje haal je een melding weg zonder te openen, met *Alles gelezen* allemaal tegelijk. Beide kun je meteen ongedaan maken. Er wordt niets verwijderd: onder *Eerdere meldingen* vind je alles terug en kun je een melding terugzetten. Ging een melding over iets wat intussen geregeld is, dan staat er *Al afgehandeld* bij.

In het menu staat bij Inbox hoeveel nieuwe meldingen er zijn. Bij Instellingen zet je aan dat je browser het meldt.

## Zoeken

De zoekfunctie doorzoekt alles wat een eigen plek heeft: onderwerpen, taken, initiatieven, leads, casussen, onderzoeksvragen, updates, Kamerstukken, opdrachten, organisatie-eenheden, samenwerkingsverbanden, personen en tags. Resultaten staan per soort bij elkaar, met de gevonden passage en hoeveel er van die soort zijn. Je vindt alleen wat je ook elders in Bouwmeester mag zien.

Zoeken opent over de pagina waar je bent, met het vergrootglas of de toets `/`. Ga je terug vanuit een resultaat, dan staan de resultaten er weer.

## Beheer

Beheer heeft vijf onderdelen. Iedereen ziet alleen waar hij iets mag; wie maar één ding mag doen, krijgt dat meteen.

| Onderdeel | Wat je er doet |
|---|---|
| **Te beoordelen** | Toegangsverzoeken, teamverzoeken, voorstellen, mensen die waarschijnlijk vertrokken zijn en dubbele eenheden. De teller zegt hoeveel er wacht; een soort waar niets wacht, staat er niet. |
| **Mensen** | Gebruikers met hun rollen, de toegangslijst, eerdere verzoeken en de API-sleutels. |
| **Organisatie** | Per eenheid het smoelenboek, de initiatieven en de modules; wat eenheden met elkaar delen; de bronnen waar de organisatie uit komt; en twee eenheden samenvoegen. |
| **Applicatie** | Koppelingen, verbindingsregels en Systeem. Bij Systeem staat bovenaan of alles werkt en wanneer de laatste back-up is gemaakt, met een knop voor een nieuwe. Op de telefoon staat dat ook op het eerste scherm van Beheer. |
| **Auditlog** | Wie wat wanneer wijzigde. |

### Auditlog

Elke wijziging in Bouwmeester wordt vastgelegd in het auditlog. Het log toont:

- Wie de wijziging heeft gedaan
- Wat er is gewijzigd
- Wanneer de wijziging plaatsvond

Het auditlog is filterbaar op type (onderwerpen, taken, verbindingen, personen, organisatie, etc.).
