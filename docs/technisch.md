# Technische documentatie

## Architectuur

Bouwmeester is opgebouwd uit drie hoofdcomponenten:

| Component | Technologie | Beschrijving |
|---|---|---|
| **Backend** | FastAPI + SQLAlchemy 2.0 + Alembic | REST API met async PostgreSQL |
| **Frontend** | React + TypeScript + React Query + @nldd/design-system | Single-page applicatie |
| **Database** | PostgreSQL 16 | Relationele database met UUID primary keys |

```mermaid
graph TD
    FE[Frontend - React] -->|REST API| BE[Backend - FastAPI]
    BE -->|SQLAlchemy| DB[(PostgreSQL)]
    BE -->|Import| TK[Tweede Kamer API]
    AG[Agent / LLM] -->|API key| BE
    FE -->|OIDC| IDP[Identity Provider]
```

## API-documentatie

De volledige API is gedocumenteerd via OpenAPI:

- **Swagger UI**: [`/api/docs`](/api/docs) - Interactieve API-documentatie
- **ReDoc**: [`/api/redoc`](/api/redoc) - Alternatieve documentatie
- **Agent Skill Guide**: [`/api/skill.md`](/api/skill.md) - Markdown-handleiding voor agent-consumptie
- **OpenAPI spec**: `/api/openapi.json` - Machine-leesbare specificatie

## Authenticatie

Bouwmeester ondersteunt twee authenticatiemethoden:

### OIDC (voor gebruikers)

In productie wordt OpenID Connect gebruikt voor authenticatie. Gebruikers loggen in via de Identity Provider van de organisatie.

### API keys (voor agents)

Geautomatiseerde systemen (agents) authenticeren met een API key:

- Keys beginnen met het prefix `bm_`
- Keys worden aangemaakt bij het aanmaken van een agent-persoon
- Verstuur de key in de `Authorization` header: `Authorization: Bearer bm_...`
- Keys kunnen geroteerd worden via de admin-interface

#### De agent die de organisatie bijwerkt

Een agent met de rol **Organisatie bijwerken (agent)** mag de organisatieboom en de mensen daarin bijwerken, overal in de boom, onder zijn eigen naam in het auditlog. Een super admin richt hem in:

1. **Organisatie**, kies een eenheid, **Agent toevoegen**. De key verschijnt één keer.
2. **Beheer**, zoek de agent op bij de rollen en wijs de rol toe.

- De key opent alleen de routes in `ALLOWED` (`backend/bouwmeester/core/organisation_agent.py`). Verwijderen, samenvoegen, rollen en alles buiten de organisatie geven een 403
- De agent benoemt zelf geen leidinggevende en verandert zelf niets aan iemand met een account of e-mailadres: een plaatsing geeft rechten. Zulke wijzigingen dient hij in als voorstel (`POST /api/organisatie-voorstellen`: een plaatsing met werkgever en dienstverband toevoegen, wijzigen, beëindigen of verwijderen, naam, functie, leidinggevende, e-mailadres). Een super admin krijgt één melding en keurt ze per reeks goed of af bij **Beheer > Te beoordelen**
- Goedkeuren voert een voorstel uit als degene die goedkeurt, met dezelfde controles als met de hand. Is er intussen iets gewijzigd, dan blijft dat ene voorstel open, met de reden erbij
- Een e-mailadres komt alleen op het profiel, nooit op de toegangslijst. Het scherm zegt erbij of het adres daar al op staat, want dan kan iemand er meteen mee inloggen. Een adres toevoegen of weghalen staat in het auditlog
- Mensen of eenheden samenvoegen en verwijderen kan niet via een voorstel
- Eenheden uit een register (TOOI, FCC) blijven alleen-lezen; een eenheid opheffen kan alleen als er niemand en niets meer onder hangt
- Rol intrekken stopt het wijzigen; lezen van de organisatie blijft dan kunnen. Een nieuwe key maken bij de agent maakt de oude meteen ongeldig

### Persoonlijke API-sleutels (voor een eigen programma)

Iedereen kan bij **Instellingen > API-sleutels** een sleutel maken waarmee een eigen programma meeleest:

- Keys beginnen met het prefix `bmp_` en gaan in dezelfde header: `Authorization: Bearer bmp_...`
- Een key ziet wat de persoon zelf ziet, volgens dezelfde zichtregels, en verandert mee als die rechten veranderen
- Een key leest alleen: `GET` op de routes in `READABLE` (`backend/bouwmeester/core/personal_api_key.py`). Al het andere geeft een 403, ook bestanden, exports, foto's, meldingen, opdrachten en beheer
- Een key werkt 90 dagen, en alleen zolang de persoon kan inloggen en dat de laatste 30 dagen ook deed
- Een key vraagt met `GET /api/api-keys/current` op tot wanneer hij werkt: `expires_at` en `login_needed_before` (de laatste keer inloggen plus 30 dagen); de vroegste van de twee telt
- De key zelf wordt één keer getoond; bewaard blijft alleen een hash
- Beheerders zien alle keys bij **Beheer > Mensen > Toegang**, achter de drie puntjes, en kunnen ze intrekken

### Toegangslijst

Toegang is beperkt tot e-mailadressen op de toegangslijst (whitelist). Beheerders kunnen de lijst aanpassen via **Beheer > Mensen > Toegang**. Nieuwe gebruikers kunnen toegang aanvragen.

## Datamodel

### Entiteitsrelaties

```mermaid
erDiagram
    CorpusNode ||--o{ Edge : "from/to"
    CorpusNode ||--o{ Task : "node_id"
    CorpusNode ||--o{ NodeStakeholder : "node_id"
    CorpusNode ||--o{ NodeTag : "node_id"
    Person ||--o{ Task : "assignee_id"
    Person ||--o{ NodeStakeholder : "person_id"
    Person ||--o{ Notification : "person_id"
    Person ||--o{ Activity : "actor_id"
    OrganisatieEenheid ||--o{ Person : "organisatie_eenheid_id"
    OrganisatieEenheid ||--o{ OrganisatieEenheid : "parent_id"
    Tag ||--o{ NodeTag : "tag_id"
    Tag ||--o{ Tag : "parent_id"
    ParlementairItem ||--o{ SuggestedEdge : "parlementair_item_id"
    Edge }o--|| EdgeType : "edge_type_id"
```

### Node types

| Type | API waarde | Beschrijving |
|---|---|---|
| Dossier | `dossier` | Beleidsdossier |
| Doel | `doel` | Beleidsdoel |
| Instrument | `instrument` | Beleidsinstrument |
| Beleidskader | `beleidskader` | Juridisch/beleidsmatig kader |
| Maatregel | `maatregel` | Concrete uitvoeringsmaatregel |
| Probleem | `probleem` | Maatschappelijk probleem |
| Effect | `effect` | Verwacht of gemeten effect |
| Beleidsoptie | `beleidsoptie` | Mogelijke aanpak |
| Politieke Input | `politieke_input` | Parlementair item |
| Bron | `bron` | Brondocument |
| Notitie | `notitie` | Vrije notitie |
| Overig | `overig` | Overige items |

### Node statussen

Het `status` veld is een vrij tekstveld (max 50 tekens). Veelgebruikte waarden:

| Status | Beschrijving |
|---|---|
| `actief` | Huidig en in gebruik |
| `concept` | In voorbereiding |
| `gepauzeerd` | Tijdelijk stilgelegd |
| `afgerond` | Voltooid |
| `gekozen` | Geselecteerde optie |
| `afgewezen` | Niet geselecteerde optie |

### Edge types

| ID | Label | Beschrijving |
|---|---|---|
| `implementeert` | Implementeert | Bron realiseert het doel |
| `draagt_bij_aan` | Draagt bij aan | Positieve bijdrage |
| `vloeit_voort_uit` | Vloeit voort uit | Voortkomend uit |
| `conflicteert_met` | Conflicteert met | Tegenstrijdigheid |
| `verwijst_naar` | Verwijst naar | Referentie |
| `vereist` | Vereist | Randvoorwaarde |
| `evalueert` | Evalueert | Evaluatie |
| `vervangt` | Vervangt | Lifecycle vervanging |
| `onderdeel_van` | Onderdeel van | Hiërarchisch |
| `leidt_tot` | Leidt tot | Causaal verband |
| `adresseert` | Adresseert | Adresseert probleem |
| `meet` | Meet | Meet doel/indicator |

### Taakprioriteiten

| Prioriteit | API waarde |
|---|---|
| Kritiek | `kritiek` |
| Hoog | `hoog` |
| Normaal | `normaal` |
| Laag | `laag` |

### Taakstatussen

| Status | API waarde |
|---|---|
| Open | `open` |
| In uitvoering | `in_progress` |
| Afgerond | `done` |
| Geannuleerd | `cancelled` |

### Stakeholder-rollen

| Rol | API waarde |
|---|---|
| Eigenaar | `eigenaar` |
| Betrokken | `betrokken` |
| Adviseur | `adviseur` |
| Indiener | `indiener` |

### Organisatie types

| Type | API waarde |
|---|---|
| Ministerie | `ministerie` |
| Directoraat-Generaal | `directoraat_generaal` |
| Directie | `directie` |
| Dienst | `dienst` |
| Bureau | `bureau` |
| Afdeling | `afdeling` |
| Cluster | `cluster` |
| Team | `team` |

## Parlementaire import

Parlementaire items worden geïmporteerd vanuit de Tweede Kamer API. Het systeem:

1. Haalt nieuwe items op (moties, kamervragen, toezeggingen, etc.)
2. Laat het taalmodel tags kiezen uit die van de open onderwerpen en de vaste boom (nooit uit de losse tags van eerdere stukken: de prompt heeft plaats voor 200). Eén gedeelde tag met een open onderwerp is genoeg om binnen te komen; een onderwerp dat afgerond, afgewezen of verlopen is telt niet mee. Toezeggingen van BZK komen altijd binnen, die van EZK alleen als ze een onderwerp raken
3. Maakt voor wat binnenkomt een `politieke_input` node aan, met voorgestelde relaties (suggested edges) naar die onderwerpen
4. Zet het stuk bij Nieuw; een taak komt er pas als iemand het oppakt
5. Bekijkt wat de laatste 90 dagen buiten de boot viel (`out_of_scope`) opnieuw als het corpus veranderde, een paar per ronde en zonder melding

### Item types

| Type | API waarde |
|---|---|
| Motie | `motie` |
| Kamervraag | `kamervraag` |
| Toezegging | `toezegging` |
| Amendement | `amendement` |
| Commissiedebat | `commissiedebat` |
| Schriftelijk Overleg | `schriftelijk_overleg` |
| Interpellatie | `interpellatie` |

### Review statussen

| Status | API waarde | Beschrijving |
|---|---|---|
| In wachtrij | `pending` | Nog niet beoordeeld |
| Nieuw, Opgepakt, Niet opgepakt | `imported` | Geïmporteerd; welke van de drie volgt uit de leeftijd (30 dagen) en de taak van wie het oppakte |
| Beoordeeld | `reviewed` | Review afgerond |
| Afgewezen | `rejected` | Niet relevant |
| Buiten scope | `out_of_scope` | Valt buiten het beleidsterrein |
