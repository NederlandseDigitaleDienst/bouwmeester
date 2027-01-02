# Bouwmeester

Policy corpus management tool for the Dutch government (BZK). Manages organisational structure, people, policy dossiers, tasks, and their relationships.

## Quick start

```bash
just reset-db    # Nuke DB, migrate, seed, start all services
just up          # Start services (if DB already exists)
just dev         # Start with rebuild (foreground, shows logs)
```

App runs at http://localhost:5173, API at http://localhost:8000.

## Just commands

Run `just` to see all available commands. Key ones:

| Command | What it does |
|---------|-------------|
| `just up` | Start all services in background |
| `just down` | Stop services (keeps data) |
| `just nuke` | Stop + delete all data |
| `just reset-db` | Full reset: nuke, migrate, seed, start |
| `just migrate` | Run Alembic migrations |
| `just seed` | Seed test data |
| `just restart-backend` | Restart backend after code changes |
| `just typecheck` | Frontend TypeScript check |
| `just lint` | Backend lint (ruff) |
| `just logs` | Follow all service logs |
| `zad logs` | Follow Zad deployment logs (production) |
| `just db-shell` | Open psql shell |
| `just worker-logs` | Follow worker service logs |
| `just import-parlementair` | Manually trigger parlementair import via API |
| `just decrypt-seed` | Decrypt seed person data (.age → .json) |
| `just encrypt-seed` | Encrypt seed person data (.json → .age) |

## Architecture

- **Backend**: FastAPI + SQLAlchemy 2.0 async + Alembic + PostgreSQL (asyncpg)
- **Frontend**: React + TypeScript + React Query + @nldd/design-system + Vite
- **Infra**: Docker Compose (dev)
- **Python**: Use `uv` for ALL python operations (never pip/poetry)

## Project structure

```
backend/
  bouwmeester/
    api/routes/       # FastAPI routers (one file per domain)
    models/           # SQLAlchemy 2.0 models
    schema/           # Pydantic v2 schemas
    repositories/     # Database access (no service layer for simple CRUD)
    services/         # Business logic (only where needed)
    migrations/       # Alembic migrations
  scripts/seed.py     # Test data seed script
frontend/
  src/
    api/              # API client functions (apiGet/apiPost/apiPut/apiDelete)
    components/       # React components by domain
    hooks/            # React Query hooks
    pages/            # Page components (route targets)
    types/            # TypeScript types and constants
```

## Backend patterns

- **Models**: `Mapped[type]`, `mapped_column()`, UUID PKs with `server_default=text("gen_random_uuid()")`
- **Schemas**: Pydantic v2, `ConfigDict(from_attributes=True)`, pattern: Base/Create/Update/Response
- **Routes**: Direct repo usage with `Depends(get_db)`, no service layer for simple CRUD
- **Registries**: New models → `models/__init__.py`, new schemas → `schema/__init__.py`, new routers → `api/routes/__init__.py`

### Adding a new model

1. Create model in `models/new_thing.py`
2. Import in `models/__init__.py`
3. Create schemas in `schema/new_thing.py` (Base, Create, Update, Response)
4. Import in `schema/__init__.py`
5. Create repository in `repositories/new_thing.py`
6. Decide who sees it: a rule in `_RULES` of `core/visibility.py`, or a reason in `OPEN_MODELS` (see "Who sees what")
7. Create router in `api/routes/new_thing.py`
8. Register router in `api/routes/__init__.py`
9. Generate migration: `just migration "add new thing"`

A table that names another thing by kind and id (`scope_type`/`scope_id`, `resource_type`/`resource_id`) has no foreign key, so the database does not clean it up. It goes in `POINTERS` of `services/loose_ends.py`, and a route that deletes such a thing calls `clear_loose_ends`. `Person.email` only follows the default address in `person_email`: change addresses through the routes, which call `mirror_default_email`, and never decide who someone is by that column. Tests: `tests/test_loose_ends.py`, `tests/test_person_emails.py`.

## Frontend patterns

- **Path alias**: `@/` maps to `src/`
- **API helpers**: `apiGet`, `apiPost`, `apiPut`, `apiDelete` in `api/client.ts`
- **Hooks**: React Query `useQuery`/`useMutation` with `queryKey` invalidation
- **Dropdowns**: `CreatableSelect` when the user may add an option inline, otherwise `Select` (`nldd-dropdown` around a native `<select>`, with `size` and `width`)
- **Rich text**: ALL description/beschrijving fields MUST use `RichTextFormField` (edit) and `RichTextDisplay` (view) — never use plain `<textarea>` for descriptions
- **Layout**: `Header.tsx` renders page title from `pageTitles` map — pages should NOT have their own `<h1>`
- **Menu**: `components/layout/navItems.ts`, for the sidebar and the phone. Seven places under two headings, *Jouw werk* (what you do) and *Opzoeken* (what you look up), with Handleiding, Instellingen and Beheer at the bottom. Something new is first a view or tab of a place that is there (Organisatie holds Eenheden, Mensen, Samenwerking and Orgplaat; Kamer holds Kamerstukken and Debatten; its path goes in `PARENTS` in `utils/navigation.ts`), and only then a place of its own.
- **First screen**: the Inbox has two lists. *Te doen* (`InboxTodo`) holds everything that asks something of this person until it is done: decisions first (`decisionsOf` in `components/inbox/decisions.ts`: what waits in *Te beoordelen*, a source that was held, tasks without an eenheid or a name), then open tasks, leads whose next action is due and open onderzoeksvragen (`GET /casussen/vragen-op-naam`). It follows how the thing itself stands, never whether a notification was read, and each row opens the place where it is handled. *Meldingen* (`InboxMeldingen`) holds only what is new: opened or cleared is gone from there, with "Ongedaan maken", and stays under "Eerdere meldingen" (`?toon=eerdere`). A notification about a decision is not shown while that decision is open in Te doen, and says "Al afgehandeld" after it (`decisionState`; a new kind goes in `partOf`). Something new that waits for a person goes in Te doen, never in a block of its own.
- **Route definitions**: `App.tsx`

### Design system (`@nldd/design-system`)

- **Elements**: use `nldd-*` elements directly; every one the app renders is imported in `components/nldd/register.ts` (`register.test.ts` fails otherwise). After a package upgrade run `node scripts/generate-nldd-types.mjs` to regenerate `nldd-elements.d.ts`.
- **Events**: never `onClick`/`onChange` on an `nldd-*` element; bridge with `useNlddEvent` from `components/nldd/events.ts`, or use a wrapper below.
- **Buttons**: `NlddButton` (label in `text`, not children; `compactBelowSm` shows only the icon on phones) and `NlddIconButton`. Operable text is `nldd-button size="inherit"`; no raw `<button>`.
- **Controls in a clickable `Card`**: put them in `ClickBoundary` (`components/nldd`), never in an element with `onClickCapture` and `stopPropagation`: that stops the click before it reaches the control.
- **Clickable list rows**: `NlddListItemButton` (action) or `NlddListItemLink` (route), both in `components/nldd/NlddLink.tsx`.
- **Fields**: a checkbox is a `Vinkje`, more lines of plain text a `TekstVak`, tags a `TagVeld`, a score of 1 to 5 a `ScoreKeuze` (all in `components/common`). A list someone edits (add, change, move, take away) goes through `useLijstBewerken`.
- **Dates and lists of names**: only through `utils/dates.ts`: `formatDateShort` in a row, `formatDateLong` in a window, `formatDateTimeShort`/`Long` for a moment, `timeAgo` for how long ago, `periodeTekst` for a period ("Sinds", "Vanaf", "t/m"). Never `toLocaleDateString`. Names in a sentence go through `opsomming` (`utils/tekst.ts`).
- **Icons**: `Icon` takes nldd icon names only; `scripts/validate-nldd-markup.mjs` rejects unknown names.
- **Colors**: `Badge color=` and the color maps use `EntityColor`, Rijkshuisstijl names (`lintblauw`, `mosgroen`, ...), never hex values or hand-picked palette steps.
- **Theme**: paars, via `data-nldd-theme` on `<html>` plus the theme import in `main.tsx`. `accent` is the theme color: buttons, navigation, selection, plain icons. A status uses a semantic role (`critical`, `warning`, `success`), a type or an initiatief its own Rijkshuisstijl color. Never use `accent` for a status or type.
- **Labels**: no uppercase or letter-spaced labels. A section label is `nldd-title size="display-6"`, a small caption `nldd-text size="xs" weight="medium" color="secondary"`.
- **Hierarchy**: one largest title per screen or window (`display-3` on a page, `display-4` in a detail window via `Modal largeTitle`); a section is `display-5` on a page and `display-6` in a window (`DetailSection`), in the normal text color and without an icon. A value is always darker than its label (`DetailMetadataGrid`, `DetailVelden`), and an empty value is left out. A tag only where it sets a row apart: no "Normaal" or "Actief" on every row. One filled primary button per screen. Deleting a thing you are looking at goes in the `ActionMenu`, in a window the one in its title bar (`onVerwijderen`). Nothing to show is an `EmptyState` without a frame, a failed request a `LoadError`. No box within a box.
- **Patterns of the design system** come first (skill `nldd-design-build`, `patterns/`). A detail opens in a sheet on the right (`Modal placement="right" largeTitle`). A form has one button at the bottom; the way out is in the title bar (`dismissText="Annuleer"`), and a delete stands apart from it. That button is never disabled because something is missing: `useFormCheck` (`hooks/useFormCheck.ts`) says it after the click, per field through `error`, as a requirement ("Een titel moet ingevuld zijn."), on a `<form noValidate>`. Disabled is left for nothing changed, a maximum or no permission. A destructive `ConfirmDialog` names both choices (`cancelLabel="Behoud onderwerp"`, `confirmLabel="Verwijder onderwerp"`), the way out first and primary. In a row what it is stands left and its status right, with the rest under the name; tags go under a title, not above it.
- **Few kinds of screens**: something new is one of these, and never a sixth: a list (`Lijst` with `LijstRij`), a board, a picture of how things hang together (network, orgplaat), a window with one thing (`DetailVenster`), and settings (`InstellingenBlok`, those that belong together as rows of one card in an `InstellingenGroep`). No cards that say what a row can say, no second way to list the same things.
- **A row** is always a `LijstRij` in a `Lijst` (`components/common/LijstRij.tsx`), also for a person (`PersonRow`) and a taak (`TaskRow`): what it is on the left with the facts in one line below, `status` and `datum` on the right, everything else behind three dots, or a single thing that is done at once and can be undone as an `icoonKnop`. What folds out under a row opens with `uitklap`, in front of it. No columns in between and no headings above them; where a row is narrow (a phone, or a window or column that is not `xl`: `useIsSmal`, filled by `Modal`) the status moves into the line. The whole row opens the thing. It is the same at every width, so a list never has a table for a wide screen and rows for a phone. A table (`nldd-table`) is only for amounts that are added up and compared (Opdrachten, Financieel) and a real matrix (`EdgeSchemaManager`).
- **The way back**: the menu stays, and every screen and window says where its back button goes. A page below another has a back button with the name of that page (`backTarget` in `Header.tsx`), never a breadcrumb in its title. A window opened from another window gets "Terug naar <titel>" by itself (`components/common/vorigVenster.ts`, filled by `DetailModals`); *Sluit* then closes them all. A page that keeps its window in the address is listed in `WINDOW_IN_URL` in `DetailModals.tsx`. Such a page opens it with `useUnderDetails`, so that it comes under a detail the address names too. Where a thing hangs (an eenheid under its parents) is a clickable first field in its window.
- **Three columns** only where people go through one thing after another: Organisatie and Kamerstukken. `useKolom` says whether there is room (1440px); then `DetailVenster kolom` stands in the inspector of the split view, and otherwise it is the sheet. Choosing another row goes through `leaveKolom`, which asks about text that is not saved, and replaces the address instead of adding a step. The open row is `huidig` in the list or selected in the tree, and the tree opens up to it. The assistant has the same place and comes before it.
- **One thing in a window** (lead, taak, onderzoeksvraag, opdracht, casus, samenwerkingsverband, onderwerp, persoon, eenheid, Kamerstuk) is a `DetailVenster` (`components/common`), always built the same, from what you need each time to what you rarely need: kind and title; the core (`Eigenschappen`), one line per fact with the label on the left, with status or fase, verantwoordelijke, date and what it hangs on; the description; what happened or was said, with one field to add to it (a lead has notes, calls and updates in one `LeadTijdlijn`, and the latest of them in one line under its title); what hangs on it; *Gegevens* (`gegevens`) with the rest, one line per fact with the label on the left, and when it was made. Tags there are plain text, and so is anything else there is nothing to do with. A block is there only when it holds something: no "Nog geen ..." in a window, which departs from the design system on purpose. Adding goes through the one *Toevoegen* in the footer (`toevoegen`), without a surface beside the next step (`stap`, `AfrondKnop`: Afronden or Heropenen), so one of the two stands out. Closing a lead is rare and stands in the menu. Taking something off the window (a contact, a file, a channel) is behind the three dots of its row, never a bin beside the name. In the title bar a pencil only where there is a form with more than the window shows (`onBewerken`), and a menu with the rest: *Titel wijzigen* without such a form, what is rarely done (`acties`), *Kopieer link* (`link`) and, last, Verwijderen. What can be changed is changed right there with `KeuzeVeld`, `PersoonVeld`, `DatumVeld`, `RegelVeld` (one line) and `TekstVeld` (`vast` without the right to change). People come to read, so none of them is a box: the value is text, and a tap opens its choices, calendar or field. An empty value is in the secondary color, an empty text only *Beschrijving toevoegen*. `DetailMetadataGrid` gives facts that are only read the same rows. What is chosen opens from its own menu (`ding`, *Bekijk ...*); a text that is not saved yet makes closing ask first. A form to make or edit one has its fields in the same order. Files are `Bijlagen`. Words: Verantwoordelijke (a casus has a Trekker), Status for a taak and opdracht, Fase for a lead and casus.
- **Adding something** looks the same everywhere: on a page the one primary button of `PageToolbar` (`add`); in a window *Toevoegen* in the footer (`toevoegen`); in a section that has its own list on a tab, a quiet *Toevoegen* with a plus in the heading (`DetailSection action`, `neutral-transparent`, `sm`), with what it adds in `accessibleLabel`; under rows you are editing in a form a small secondary one. Never a second one in an empty state.
- **Mine first**: Taken opens on *Mijn taken* (what is not done, late on top); `?toon=alle` has everyone's. What a window shows with a `link` is kept by `DetailVenster` under *Laatst geopend* at Meer.
- **Width**: a list, board or table takes the whole page. Settings, forms and text stand in `LeesKolom` (768px, from the left), never in a `max-width` of their own.
- **Everything links**: a name of a thing in a field or text opens it. `DingLink` (`components/common`) for a task, lead, casus, vraag, opdracht, onderwerp, initiatief, eenheid or samenwerkingsverband, `PersonName` for a person; a choice gets `ding` on `KeuzeVeld`, which puts the way there under it in the menu. All go through `useOpenDing`; going to a page from a window is `useGaNaar`, which closes the windows over it. Whatever takes someone away from an open window or column (also the menu, a view switch or a search result) goes through `askBeforeLeaving` (`utils/leaving.ts`), which `useGaNaar` and `NlddListItemLink` do by themselves: it asks first when there is text that is not saved. Addresses come from `initiatiefPath`, `casusPath`, `vraagPath` and `eenheidPath`. The way back is `Koppelingen`, in the window of a person, eenheid and node (`GET /{people,organisatie,nodes}/{id}/koppelingen`, `services/koppelingen.py`): a new kind of link to one of these goes in there. Tests: `tests/test_koppelingen.py`.
- **A list**: filters in the order status or fase, verantwoordelijke, date or year, the rest. More than one sensible order is a `SortMenu` in `sort` of `PageToolbar`, with `sorteer` (`utils/sorteer.ts`): empty always last. No rows is `LijstLeeg`, which tells "Nog geen taken" from "Geen taken gevonden".
- **A person** has one card, `PersonDetailModal`, opened everywhere with `usePersonDetail().openPersonDetail(id)`. A list of people is made of `PersonRow`, a name in a text or field is a `PersonName`; never a card, popover or profile of your own. What the card offers comes from `can_edit`, `can_place`, `can_change` and `can_end` of the API, which ask the guards in `core/authority.py`. Old links (`/organisatie?persoon=`) go to Mensen (`useOldPersonLink`), where the card stands beside the list. Mensen keeps the open card in its address (`/people?person=`) and gives its rows an `openPersonDetail` of its own.
- **Loading**: `LoadingSpinner` for a page or panel; a raw `nldd-activity-indicator` only inline in a button or row.
- **CSS**: no own `class`, `style`, plain HTML or stylesheet rule where a component does the job; `npx nldd lint` runs with the `pure` rules on (`.nldd-lint.json`) and CI fails on a new finding. `.nldd-lint-baseline.json` holds what is still ours: the orgplaat, the relatiematrix, graph canvases, the drop overlay. After removing some, run `npx nldd lint --tighten-baseline`; never `--update-baseline` to get a new one through without saying so in the PR. `utilities.css` only shrinks; `scripts/validate-css-classes.mjs` checks every class used has a rule.
- **No squeezed text** (one letter per line): an `nldd-container` without a width claims 100%, so in a `row` every container gets `grow width="0"` or `width="fit-content"`; `validate-nldd-markup.mjs` fails otherwise. A row with a field next to something of a fixed width is a `wrap`, with `grow width="200px"` on the field. `e2e/squeezed.spec.ts` opens every page and window at 360px and measures it (CI job `frontend-squeezed`, data from `backend/scripts/seed_long_names.py`); a new page goes in its `PAGES`.
- **Layout recipes**: a group as wide as its content is `nldd-container width="fit-content"`; the part of a `row` that takes the rest is `grow width="0"`; in a `wrap`, `grow width="240px"` with the width it needs. A name that opens something is `nldd-button size="inherit"` in an `nldd-text`. A disclosure is `NlddListItemButton expanded=` with an `nldd-icon-cell disclosure`. A board is `nldd-kanban` with its `move` event. A card never holds a card: use `nldd-box` for the outer one.
- **Top of a page**: `PageToolbar`, on every page with something to search, filter or add; never a row of your own, and never an `nldd-toolbar` for search and filters. It fixes the order (`search`, `filters`, `sort`, `view`, `actions`, `add`) and the height: everything is `md`, so pass no `size`. Up to two filters stand beside the search field; more go together on a line below it, by themselves. `filters` are `FilterSelect`s, or another field in a `FilterSlot`; no label above them, so the first option names the filter ("Alle statussen"), and `width` is what that name needs: it is never cut off (`WIDE_FILTER` for "Alle verantwoordelijken"). Pass what they are set to in `active` (`activeValue`/`activeValues` in `utils/activeFilters.ts`). Every width shows those as tokens under the bar, with `found` ("3 taken") below them while something narrows the list; no button that clears all. This follows the design system's pattern `filtering`, except that the fields stand in the bar and not in a column of their own. `view` is a `ViewToggle` with icons. `add` is the one primary button; everything else you can do goes in `actions`, behind the three dots. Below `lg` (`useIsCompact`) it is one line, with the filters in a sheet and the view as a menu. `SectionTabs` go above it. The same view has the same icon everywhere: Lijst `bullet-list`, Bord `columns-3`, Netwerk `git-fork`.
- **Phone** (`useIsPhone`, ≤ 640px): the main navigation is a bar at the bottom (`PhoneNavBar`): Inbox, three tabs people may choose themselves (`phoneTabs.ts`, kept per device), and Meer, a page (`MeerPage`) with every other place. A new place goes in `navItems.ts` and shows up there and in the sidebar. A page's add button is the plus in the title bar; `PageToolbar`'s `add` does that. There is no bell on any screen: the Inbox lists the notifications and its menu item or tab counts them, and the switches for browser notifications are at Instellingen. The title bar stays put and has the back button (`backTarget` in `Header.tsx`; a detail outside the path sets its own title with `usePhoneTitle`). Sections of a page: `SectionTabs`. A view switch: `ViewToggle`, in words (`variant="text"`) when the views differ in what they show, such as those of Taken, Kamer and Organisatie and the parts of a tab of Beheer; `SectionTabs` is only for the first level under a page. Both become a menu button when they do not fit. More than one action on a row: `RowActions` as the last segment; on a page, in a title bar or in a form line: `ActionMenu` (both in `components/nldd`). `Modal` is a bottom sheet by itself. A detail over a page is a history step, so back closes it: `useDetailStack` (task, node, opdracht, lead, person, samenwerkingsverband) or `useUrlSheet`. The window on top stands in the address of every page (`DETAIL_KEYS`: `?task=`, `?lead=`, `?onderwerp=`, `?opdracht=`, `?persoonskaart=`, `?verband=`), so a reload or a shared link opens it again and closing takes it out. A page that writes its own filters to the address leaves the other words in it. None of these has a page of its own: `/nodes/<id>` (with `?tab=`) and `/samenwerkingsverbanden/<id>` go to the window over the list (`NodeRedirect`, `SamenwerkingsverbandRedirect`), and a `PageToolbar` inside a window gets `inWindow`. A window to create or edit something gets `form` on `Modal`: back closes the form first, and it asks before throwing away what was filled in (`onLeaveForm` when editing is a state of a window that stays open). Every `nldd-toolbar-item` has something in `slot="overflow"`, or it is gone on a phone.
- **Speed**: what someone does shows within about 100 ms, and what costs time is the number of web components on the page. A list that can grow long goes in `InDelen` (`components/common`, built on `hooks/useFirstRows.ts` with `MeerTonen`): a screenful first, more while scrolling. Several lists under each other go in `Groepen`, which leaves out the groups below the screen. Counts, selection and totals work on the full data, not on the rows shown. `Select` and `CreatableSelect` keep a long list of options out of the page until someone touches the field. The lower part of a detail window goes in `AfterPaint`. A change of a field shows at once with `optimistic` on `useMutationWithError`, and comes back when the server refuses; not for deleting, publishing or rights. Something that opens a page or a detail fetches its data on `useIntent` (`hooks/usePrepare.ts`, same query keys as the page), tabs and a view switch with `onIntent`. A hook whose data is prepared exports its query (`leadMetricsQuery`), and both use that: a key typed twice drifts, and then every click fetches for nothing. Answers live only in the memory of the tab: never in localStorage or a service worker. `AuthContext` wipes them at logout and for another person, and `queryClient.ts` after a 403 or 404. A window that is closed asks for nothing: `useOpenedOnce`. A page in `App.tsx` is a `lazyPage`; something heavy that few screens need (mermaid, the rich text editor) comes in with `import()`.
- **A new version** reaches a tab through `utils/appUpdate.ts`, never through the events of the service worker (a page loaded while a worker installs misses them). The page itself comes from the server first and from the precache only without a connection, so refreshing always gives what is live. A tab loads again by itself only when nothing was typed and at a good moment (just opened, back after five minutes, going to another page); otherwise `NieuweVersieBanner` offers it. Never call `location.reload()` because of a deploy anywhere else.
- **Checks**: `npx tsc -b && npx eslint src && npx nldd lint && node scripts/validate-nldd-markup.mjs && node scripts/validate-nldd-tokens.mjs && node scripts/validate-css-classes.mjs && npx vitest run` (in `frontend/`).

### Adding a new page

1. Create page component in `pages/NewPage.tsx` (no `<h1>`, Header handles it)
2. Add route in `App.tsx`
3. Add nav item in `components/layout/navItems.ts`
4. Add title in `Header.tsx` `pageTitles` map

## UI conventions

- On screen a node is an **onderwerp** and the corpus is **Beleid**; in code and paths they keep their names. An edge is a `verbinding`, an issue an `onderzoeksvraag`, a notification a `melding`. `betrokkene` has a role, `belanghebbende` has belang and houding.
- What failed is said as "Lead verwijderen is niet gelukt", never "Fout bij ...". Errors of the API are shown to people as they are (`ApiError.message`), so write them in plain Dutch, without words from the code. An empty list says "Nog geen taken"; one that a filter emptied "Geen taken gevonden".
- Dutch labels throughout. A button that does it now is an imperative (Bewaar, Annuleer, Sluit, Voeg toe, Maak aan, Verstuur, Verwijder taak); one that opens something first is an infinitive (Bewerken, Toevoegen, Verwijderen)
- Where someone works and who employs them are two things, each with its own words everywhere: **Werkt bij** (the eenheid) and **In dienst bij** (the employer, also when it follows from the eenheid). Between them stands only how someone works there when the employer is another one ("Op opdracht", `werktHierTekst`; the field is called "Werkt hier", never "Dienstverband"). An employer on a row or card is a `WerkgeverTag`, with its fixed color from `utils/werkgever.ts`, the same as on the orgplaat and never without its name; `WerkgeverVerdeling` counts them above a list. A new color goes in `KLEUREN` (`services/werkgever.py`), `utils/werkgever.ts` and `orgplaat.css`.
- A team name says little by itself. Wherever one stands outside the tree or its own window (the card of a person, Mensen, a list to choose from, a request) it has what it is a part of behind it: "Kwartiermakersteam · NLDD". That is `onderdeel_van` from the API (`services/werkgever.py`: the nearest afkorting above it, nothing for an organisation by itself), shown with `eenheidNaam`, and in a choice with `eenheidOptie` (`utils/eenheid.ts`). In the window of an eenheid the parts stand in under each other, with "Onderdeel van ..." from the second level.
- Who leads an eenheid is a **Leidinggevende** (a minister or staatssecretaris a Bewindspersoon), not a manager or coördinator.
- What Eenheden and Mensen start with comes from `useEigenOrganisaties`, for both the same.
- Organisatie types: Ministerie, Directoraat-Generaal, Directie, Afdeling, Team
- Role labels defined in `ROL_LABELS` (`types/index.ts`) for display
- Node types: Dossier, Doel, Instrument, Beleidskader, Maatregel, Politieke Input
- Color maps (`NODE_TYPE_COLORS`, `ORGANISATIE_TYPE_BADGE_COLORS`, `TASK_PRIORITY_COLORS`, ...) in `types/index.ts`, all `EntityColor`

## Key data relationships

```
Person
├── Task (assignee_id)
├── ResourcePermission (eigenaar/betrokken/adviseur on any resource)
├── PersonRole (role assignments, system or scoped to eenheid)
├── OrganisatieEenheid (member via organisatie_eenheid_id of PersonOrganisatieEenheid; `werkgever_eenheid_id` daarop zegt bij wie iemand in dienst is als dat niet de eenheid zelf is, en geeft nooit rechten; wie de werkgever is, zegt alleen `in_dienst_bij` in `services/werkgever.py`, en elk antwoord van de API heeft dat als `in_dienst_bij`, en een onderdeel (`GEEN_WERKGEVER_TYPES`) is het nooit; lijsten en tellingen gaan via `listed_on`/`not_ended_on`, zodat een geplande einddatum pas op die dag telt; wie elders werkt, staat bij de werkgever onder "In dienst, werkt elders" (`EldersWerkzaam`, `personen_elders` in de boom: wie er ook zelf staat telt daar niet nog eens), apart geteld en zonder tweede plaatsing)
├── OrganisatieEenheid (leidinggevenden via PersonRole `unit_manager`; een eenheid kan er meer hebben, met gelijke rechten. Erbij en eraf gaat per persoon: `add_manager_ids`/`remove_manager_ids`)
├── Activity (actor_id)
├── Notification (person_id)
└── Absence (person_id / substitute_id)

CorpusNode (dossier/doel/instrument/beleidskader/maatregel/politieke_input/probleem/effect/beleidsoptie)
├── Edge (from_node_id / to_node_id, typed via EdgeType)
├── Task (node_id, nullable: een taak hangt aan een node, aan een casus of aan een vraag zonder casus, zie ck_task_anchor)
├── ResourcePermission (resource_type=corpus_node, resource_id=node_id)
└── NodeTag (node_id → Tag, hierarchical tagging)

Tag (hierarchical, parent_id self-ref)
└── NodeTag (many-to-many with CorpusNode)

ParlementairItem (tracks imported parliamentary items: moties, kamervragen, toezeggingen, etc.)
├── De import maakt nooit taken en niets wacht op een mens: dat gaf ruim duizend taken op niemands naam. Een taak komt er pas als iemand een stuk oppakt (`PUT /parlementair/imports/{id}/oppakken`). `imported` valt uiteen in nieuw, opgepakt en niet_opgepakt (`_stand` in `repositories/parlementair_item.py`), berekend uit leeftijd (`NEW_FOR`, 30 dagen) en de taak, nooit opgeslagen
├── Wat binnenkomt bepaalt het corpus: één gedeelde tag met een open onderwerp (`_open_subject`; afgerond, afgewezen en verlopen tellen niet). Toezeggingen van BZK komen altijd binnen, die van EZK alleen zo (`needs_match`). `out_of_scope` zet alleen de import, en `_second_look` bekijkt het 90 dagen lang opnieuw als het corpus verandert; `rejected` is het oordeel van een mens en blijft staan. Tests: `tests/test_parlementair_second_look.py`
├── SuggestedEdge (proposed edges to corpus nodes, pending review)
├── CorpusNode (corpus_node_id, the created politieke_input node)
└── type discriminator (motie, kamervraag, toezegging, amendement, ...)

Lead ── 1:1 ──> Casus (start vanuit de kolom in_the_pocket; de lead blijft daarna bewerkbaar en zijn kolom volgt de casus (`services/lead_volgt_casus.py`: koelkast, afgewezen, of done in de laatste fase; anders de startkolom; zonder casus zet niemand een lead zelf in done (409), ook niet door een kolom te verwijderen; done is standaard niet publiek, zodat afronden niets openbaar maakt), maar 409 op zelf een andere kolom kiezen, een ander initiatief, samenvoegen, verwijderen en een eigen Mattermost-kanaal, en op wat hij op de publieke pagina toont: de publieke velden, publiceren met publieke tekst (ook bij aanmaken) en titel of publieke tekst van een gepubliceerde update; eraf halen mag)
├── Casus (lead_id RESTRICT, initiatief_id, fase (dummy), startvoorwaarden JSON (dummy), lessen (intern); de casus zelf gaat nooit naar buiten, alleen public_title/public_resultaat/public_lessen na vrijgeven (published_at), zolang hij in de laatste fase staat, zie "Naar buiten")
│   ├── Issue (casus_id, leeg bij een vraag van het initiatief zelf (`/initiatieven/{id}/vragen`, `core/werkplek.py`); initiatief_id (kan leeg zijn bij een vraag in een casus; het initiatief van een vraag komt altijd uit de casus, anders uit dit veld); antwoord (intern); title, toelichting, is_onderzoeksvraag, assignee_id SET NULL (eigenaar, lid van het initiatief), status open/in_progress/done, sort_order, dod_checked JSON). Er is geen story-laag: issue > taak > subtaken. De status volgt de hoofdtaken eronder via `IssueRepository.sync_status` na elke taakwijziging (iets loopt of is af, ook alles af: in_progress; alles open: open als het done was, anders blijft hij staan). Afgerond wordt een issue alleen met de hand, via de Definition of Done (`DodModal.tsx`, ook vanuit het bewerkvenster); een afgerond issue blijft afgerond zolang alle taken af zijn. Subtaken en geannuleerde taken tellen niet mee.
│   │   ├── Onderzoeksverslag (issue_id CASCADE, uniek; bestand via core.storage onder verslagen/; openbaar_op = akkoord om naar buiten te gaan, vervalt bij een nieuw bestand en bij intrekken of heropenen van de vraag). Een onderzoeksvraag heeft ook public_title/public_answer/published_at: alleen die tekst gaat naar buiten, zolang de vraag af is.
│   │   └── Task (issue_id SET NULL; casus_id wordt uit het issue gevuld)
│   │       └── Task (parent_id: subtaak, staat als opsomming onder de hoofdtaak, nooit als eigen taak of kaartje; alleen uit oude gegevens, en bij het verhuizen van de vraag krijgt ze het issue_id van de vraag)
│   ├── Task (casus_id, losse taak op de casus, zonder issue)
│   │   ├── TaskComment (task_id CASCADE, author_id SET NULL; content; @-vermeldingen via mention_helper)
│   │   └── TaskAttachment (task_id CASCADE; bestand via core.storage onder taken/)
│   ├── ResourcePermission (resource_type=casus; rol trekker/teamlid, alleen wie het initiatief kan zien)
│   ├── MattermostChannelLink (scope_type=casus, scope_id zonder DB-FK; alleen een privékanaal met de bot erin; `casus_updates_enabled` zet de voortgang aan, `van_de_lead` als het kanaal bij de start van de lead meekwam en bij het weghalen van de casus teruggaat). Koppelen, wijzigen en ontkoppelen volgt `require_can_change_casus`; de rollenmatrix staat in `tests/test_casus_kanaal.py`, niet in `test_casus_toegang.py`.
│   └── CasusKanaalbericht (casus_id CASCADE; elk voortgangsbericht met status geen_kanaal/wacht/verstuurd/mislukt/uit, ook zonder kanaal; `services/casus_kanaal_service.py` maakt en verstuurt ze na de commit, de worker pakt op wat bleef hangen, `POST …/kanaalberichten/{id}/opnieuw` doet het met de hand)

Backlog: `GET /casussen/backlog?initiatief_id=` geeft `{issues, losse_taken}`: alle issues van alle casussen van een initiatief met hun casus en hoofdtaken (subtaken op het kaartje), plus de taken zonder issue (weergave Backlog van de tab RegelReis, met een mini-kanban per issue; een kaartje opent het taakdetail met opmerkingen en bijlagen via `/tasks/{id}/comments` en `/tasks/{id}/attachments` in `api/routes/task_comments.py`). Zichtbaarheid loopt via de casus, net als `GET /tasks?casus_id=`: buiten een zichtbaar initiatief 404 (`require_initiatief_visible` in `core/initiatief_context.py`).

Toegang tot casuswerk (vaste regel, bewaakt door `tests/test_casus_toegang.py`): issues en taken van een casus zijn alleen zichtbaar voor wie het initiatief kan zien (direct lid of via een gekoppelde eenheid, `GET /initiatieven/{id}/personen` geeft die lijst met `rol` en `via_eenheden`). Een casustaak is daarbuiten overal 404 en ontbreekt in elke takenlijst, ook `/tasks/my`, de inbox en de chat-tools (`apply_casus_filter` in `repositories/task.py`). Wie een casustaak doet, trekker of teamlid is, moet lid zijn van het initiatief (`require_initiatief_member`, anders 400). De UI biedt alleen leden aan (`hooks/useInitiatiefPersonOptions.ts`); de backend is de bewaker. Elke nieuwe route of lijst die casuswerk teruggeeft, volgt deze regel en krijgt een test in dat bestand.
└── ResourcePermission (resource_type=lead; rol contactpersoon/opdrachtgever/betrokken = extern)

Opdracht (fcc_id + begrotingsjaar uniek: een FCC-project heeft per begrotingsjaar een eigen opdracht; alleen het laatste jaar volgt FCC en wordt teruggeschreven.)
Boekhoudregels, bewaakt door `tests/test_opdracht_boekhouding.py`:
- FCC kent alleen bedragen van zijn eigen "huidig jaar" en zegt niet welk jaar dat is. `FCC_BEGROTINGSJAAR` in `app_config` is het bevestigde jaar (`services/fcc_jaren.py`). Begint er een nieuw kalenderjaar, dan neemt de import geen bedragen over en schrijft hij niets terug tot een beheerder bevestigt (`PUT /fcc/begrotingsjaar`, venster "Aansluiting met FCC"). Leid het jaar nooit af uit de datum.
- De import vergelijkt per bedrag ons bedrag, het vorige van FCC (`fcc_raw_data`) en het nieuwe (`voeg_samen` in `services/fcc_bedragen.py`). Aan twee kanten gewijzigd is een `conflict`, en dat blijft staan tot iemand kiest. Leeg is iets anders dan nul.
- Budget van een geannuleerde opdracht telt niet mee in een totaal, gerealiseerd wel: `telt_mee` (`utils/financieel.py`) en `opdrachtTotalen` (`utils/bedragen.ts`). Een totaal gaat over één begrotingsjaar of zegt erbij dat het alle jaren zijn.
- Bedragen zijn `Decimal` met twee decimalen; de frontend telt op in centen. Een wijziging van bedrag, jaar of status bewaart oud en nieuw in `wijzigingen` (`GET /opdrachten/{id}/wijzigingen`).
- Een instrument met opdrachten is niet te verwijderen (409).
- Elke ronde van de FCC-import laat een `SyncRun` achter (`services/fcc_status.py`), ook zonder wijziging; `fcc_sync_log` zegt alleen wat er wijzigde. Lukt het een dag niet, dan horen de super admins het. De reden komt uit `services/fcc_fout.py` en noemt nooit het adres, de sleutel of wat FCC stuurde.

Initiatief
├── Lead (initiatief_id) — funnel-stage tracking
├── ResourcePermission (eigenaar/contributor/viewer per persoon of eenheid)
├── InitiatiefUpdatePost (publication posts; published_at IS NULL = concept)
│   ├── InitiatiefUpdateVraag (vrijgegeven onderzoeksvragen die de update meeneemt)
│   └── InitiatiefUpdateCasus (vrijgegeven afgeronde casussen die de update meeneemt)
├── InitiatiefCirkel (alleen met rollen_enabled; één ankercirkel per initiatief, parent_id leeg; doel, focus[]; subcirkels later)
│   └── InitiatiefRol (cirkel_id; status concept/open/belegd, vervuller_id SET NULL, ronde; doel, aanspreekbaar_op[], domein[], feedback; geeft geen toegang)
│       ├── InitiatiefRolInteresse (person_id, ronde, invulling, vastgelegd_door_id; alleen bij een open rol, ook voor een ander)
│       └── InitiatiefRolRaakvlak (rol_a_id < rol_b_id, omschrijving; één rij per paar, zichtbaar bij allebei)
├── InitiatiefPersoonFocus (person_id, focus[]; vrije regels per persoon)
└── slug (unique URL-segment, eenmalig instelbaar via /settings)

Rollen en werk per persoon (`api/routes/initiatief_rollen.py`): lezen (ook export) wie het initiatief ziet, beheren (ook import) bijdrager of eigenaar; vervuller, interesse en focus alleen voor leden (`require_initiatief_member`). Toewijzen zet belegd; open zetten bij een belegde rol is opnieuw toewijzen: vervuller eraf, `ronde + 1`. `GET /initiatieven/{id}/personen/{person_id}/werk` geeft focus, rollen, interesse, leads, casussen, open issues en open taken binnen dit initiatief, en is 404 voor wie geen lid is en daarvan niets heeft (geen naam van een willekeurige persoon); de toegangstest staat in `tests/test_casus_toegang.py`.

StakeholderAssessment (belang/houding/invloed per persoon op een scope)
├── Op een node staan rol (ResourcePermission) en belang/houding in één lijst, één rij per persoon (`NodeBetrokkenen.tsx`, `utils/betrokkenen.ts`), maar het blijven twee tabellen met elk hun eigen recht: een rol geeft toegang en een melding, een assessment geen van beide. Toevoegen en verwijderen gaat dus apart, en houding staat alleen op die tab, nooit in een samenvatting of melding.
├── scope_type=corpus_node OR initiatief
├── scope_id (polymorphic FK; access-check in route, geen DB-FK)
└── unique (person_id, scope_type, scope_id)
```

Tabs of an initiatief (`InitiatiefPage.tsx`), six at most: Leads, RegelReis, Updates, Mensen, Beleid, Instellingen. Something new becomes a view (`ViewToggle variant="text"` above the toolbar, `?weergave=`) of one of these, not a tab: Backlog and RegelRitme are views of RegelReis (`InitiatiefCasussen.tsx`), the roles of Mensen (`MensenEnRollen.tsx`), where the list of people also opens what someone does here. The blocks of Instellingen stand under Algemeen, Beleid (search terms), Mattermost, Leads, Casussen and Rollen (`InitiatiefInstellingen.tsx`); a new one goes under the subject it belongs to. Links to a former tab go through `formerTabTarget` in `utils/initiatiefRoutes.ts`.

### Initiatieven and Beleid

`services/initiatief_beleid.py`, routes in `api/routes/initiatief_beleid.py`, screen `InitiatiefBeleid.tsx`.

- `InitiatiefNode` is the one link between the two: an initiatief works on a probleem, beleidsoptie, maatregel or instrument (`WERKT_AAN`, 400 for the rest). There is no role on it and no kind of node for an initiatief: the kind of node says whether it is explored or carried out (`WERKT_AAN` in `waarom.ts`). A doel or effect is never linked; it follows from the connections.
- The chain (`GET /nodes/{id}/keten`) goes from probleem over beleidsoptie, maatregel or instrument and effect to doel. It only goes on in one direction, so another maatregel for the same doel is not in it. Between two of the same kind (effect and effect, instrument and maatregel) the connection itself says which comes first. `verwijst_naar`, `conflicteert_met` and `vervangt` are no step.
- *Nieuw uit de Kamer* says for every row why it is there: it fits a node they work on, or a search term found it (the same line as Mattermost: the term is on and the stuk is relevant enough). Never a row without a reason. What only mentions a term (`_gaat_erover`: a score under `DREMPEL_HOOG`, an agenda, a list of decisions, a beslisnota) is counted below the list and shown on request; for Mattermost nothing of that counts.
- *Hoort hier niet bij* (`InitiatiefStukWeg`) only takes it off this list. It does not touch the stuk, its connections or the counters of a search term.
- None of this decides what is imported or what goes to Mattermost.
- A trial (`services/onderwerp_proef.py`, off until `ONDERWERP_PROEF_ENABLED`): the model chooses from our own subjects for the stukken of the last month and quotes the sentence that shows it; a sentence that is not in the stuk does not count. It is only kept (`StukOnderwerp`) and read at `GET /parlementair/onderwerp-proef`. Keep it out of the import, the lists and Mattermost until the numbers have been looked at and agreed. Subjects are internal, so only VLAM. Tests: `tests/test_onderwerp_proef.py`.
- Tests: `tests/test_initiatief_beleid.py`.

## Initiatief settings & publieke pagina

Per-initiatief feature-toggles (eigenaar-only via `PUT /api/initiatieven/{id}/settings`; `public_page_enabled` aanzetten kan alleen een super admin, uitzetten wel de eigenaar):

- `funnel_enabled` — toont engagement_type + drie 1-5 scores op leads van dit initiatief
- `public_page_enabled` — opt-in publieke pagina op `/c/:slug`
- `score_strategisch_label` / `score_politiek_label` / `score_positie_label` — eigen labels die de defaults overschrijven
- `dod_items` — Definition of Done (lijst eisen) bij het afronden van een issue, voor alle casussen van het initiatief; leeg = `DEFAULT_DOD` in `schema/casus.py`

Slug-rules in `backend/bouwmeester/core/slug.py`: lowercase, `[a-z0-9-]`, niet leeg, niet in `RESERVED_SLUGS`. Eenmalig instelbaar via UI (immutable na save in v1).

Publieke endpoints (`api/routes/public_initiatief.py`):
- `GET /api/public/initiatieven/by-slug/{slug}` en `GET /api/public/initiatieven/by-slug/{slug}/verslagen/{verslag_id}` (download, altijd als bijlage)
- Zitten in `_PUBLIC_PREFIXES` van `auth_required.py` — geen auth nodig
- Returnen 404 als slug niet bestaat OF `public_page_enabled=false` (geen 403 om bestaan niet te lekken); de download ook als het verslag niet buiten mag, zonder onderscheid
- Two-step query (lookup zonder relations, daarna eager-load) om timing-side-channel te beperken
- Toont naam/beschrijving/kleur, gepubliceerde `InitiatiefUpdatePost` records (`published_at IS NOT NULL`) met de vragen en casussen die ze meenemen, lopende casussen van leads die daarvoor zijn opengezet, en de beantwoorde vragen en afgeronde casussen die nu buiten mogen
- Noemt niet wie iets publiceerde; dat is alleen binnen te zien
- Elke tekst gaat door `verwijzingen_als_tekst` (`schema/publieke_tekst.py`): een @- of #-verwijzing wordt gewone tekst, zonder id
- Frontend route `/c/:slug` in `App.tsx` zit buiten `AuthGate`; `<meta name="robots" content="noindex">` op de pagina, plus blanket `Disallow: /` in `frontend/public/robots.txt`

### Naar buiten

Wat van binnen naar buiten mag, bepalen alleen `services/publieke_vragen.py` (onderzoeksvragen en hun verslag) en `services/publieke_casussen.py` (afgeronde casussen). De tab Updates, de publieke pagina en de mailbrief lezen daar.

- Naar buiten gaat alleen tekst die iemand daarvoor schreef: `public_title`/`public_answer` van een afgeronde onderzoeksvraag, `public_title`/`public_resultaat`/`public_lessen` van een casus in de laatste fase van de funnel. Titel, toelichting, intern antwoord, team en lessen blijven binnen.
- Vrijgeven (`PUT …/publiek`) is een eigen handeling van een bijdrager of eigenaar van het initiatief (`require_can_publish_issue`); intrekken (`DELETE …/publiek`) mag iedereen die de casus wijzigt. Een statuswijziging publiceert niets.
- Niet meer af is niet meer buiten: een vraag die heropend wordt of geen onderzoeksvraag meer is, en een casus die niet meer in de laatste fase staat (ook als de funnel verandert, bv. een fase erachter), krijgt `published_at` leeg. De tekst blijft bewaard; opnieuw vrijgeven is weer een eigen handeling.
- Het onderzoeksverslag gaat pas mee na een expliciet akkoord (`openbaar_op`) en als de vraag buiten is. Het akkoord vervalt bij een nieuw bestand en bij intrekken of heropenen. Buiten heet het bestand naar de publieke vraag (`publieke_verslagnaam`), en een upload moet beginnen met de signatuur van zijn type (`validate_upload(..., signatuur_verplicht=True)`).
- Publieke tekst (vraag, casus, titel en tekst van een update) weigert een @- of #-verwijzing (`geen_verwijzingen`) en wordt gestript; een concept van daarvoor publiceert pas als de verwijzing eruit is.
- Een gepubliceerde update is als mailbrief te downloaden (`GET …/updates/{id}/eml`): een concept voor Outlook zonder ontvangers, alleen met wat ook op de publieke pagina staat.
- Tests: `test_beantwoorde_vragen.py`, `test_afgeronde_casussen.py`, `test_onderzoeksverslag.py`; de 404's voor de publieke routes en voor buitenstaanders in `test_casus_toegang.py`.

## Search

`repositories/search.py` searches every kind of thing that has a place of its own; a new kind gets a generated `search_vector` with a GIN index, an entry in `searches` and `_URLS`, and in `_TYPE_PERMISSION` (`api/routes/search.py`) the permission its own list asks, or `None` when membership of the initiatief decides. Each type keeps five places among the results; `total` and `counts` say how many there are in all. What a personal API key may not open goes in `_NOT_FOR_KEYS`.

On screen there is one place to search: `SearchWindow`, an `nldd-search` over the page (a sheet on a phone), opened with `useSearchWindow` by the magnifier and `/`. It is a history step like a detail, so back closes it and going back from a result shows the results again. No search page: `/search?q=` is only an address for old links and the assistant, and opens the window.

## Beheer

`pages/AdminPage.tsx` with `components/admin/useAdminParts.ts`: five tabs (Te beoordelen, Mensen, Organisatie, Applicatie, Auditlog), each with parts under it. A new part goes in that list, with its group, the right the backend asks and, when it holds decisions, its count.

- What waits for a decision goes in Te beoordelen and only shows while something waits. Everything else is a part of its own, one tap from the first screen: nothing behind three dots, and no screen inside a screen.
- How the system is doing and the last backup (`SystemSummary`) stand on top of the first screen on a phone and on top of Systeem. Everything works is one line; only what falters is listed. Technical things such as versions stand at the bottom.
- Notifications link to `/admin?tab=<id>`. An id never changes; a part that moves gets a line in `MOVED_PARTS`.
- An administrator of one ministry holds rights such as `whitelist:manage` only there, so what counts for the whole system asks `hasSystemPermission`.

## Assistant (chat)

The assistant can read and do what the person can in the UI, because its functions *are* the API routes. `services/chat_api.py` builds the catalog from the routes and calls them inside the process as the person who is chatting: same permission gates, validation, notifications and visibility rules.

- A new route is a function of the assistant right away. `tests/test_chat_api.py` fails until its path prefix has a subject in `ONDERDELEN`, or the route has a reason in `UITGEZONDERD` (login, own API keys, secrets, database import). A route that changes something also needs a Dutch label from `services/chat_labels.py`; that is what the confirmation card says.
- Every change waits for a click on a card. The card is built from the route and the values, never from text of the model. A POST that only reads is listed in `_LEEST_MET_POST` and runs without asking.
- The model works in rounds: call a function, look at the result, call the next. One HTTP request does a few seconds of that and answers `verder: true`; the frontend then calls `POST /api/chat/continue`. After the last card of a question it goes on with the results.
- Anything the model reads can hold hidden instructions. So nothing is changed or sent without a click, rights are checked again at the click, a function's answer only comes back in the `tool` role, and an answer never fetches an address by itself (images become links, a mermaid chart with an address stays code).
- A card gets a warning (`waarschuwing` in `chat_labels.py`) when it changes access, publishes, sends or deletes, and is then left out of "Bevestig alle". A new route like that belongs in the lists there.
- A quick lookup in `chat_service.py` that shows part of a list says so: `_lijst` gives `totaal` and a `let_op`, `_alles` reads every page. Never return the number of rows shown as the count.
- The chat asks for `DataSensitivity.CONFIDENTIAL`: names, tasks and amounts only go to a provider allowed to have them (VLAM).
- Text from a lead or stand-up goes to VLAM only, whatever `LLM_PROVIDER` says. That includes what a lead follows (its search terms) and tags that only leads have. Ask for `get_llm_service_for(DataSensitivity.CONFIDENTIAL, ...)`; `get_llm_service` is for public text. `tests/test_leads_only_vlam.py` lists who may call it.
- Tests use the scripted model in `tests/chat_script.py`.

### In Mattermost

`services/mattermost_assistent.py`: the same assistant in a direct message with the bot. On as soon as Mattermost and VLAM are set up, until an admin sets `MATTERMOST_ASSISTENT_ENABLED` to false. It runs in the worker, next to the websocket (`op_de_achtergrond`), on routes of its own app object; `ACTING_PERSON_KEY` on the scope says for whom.

- Only a linked account of someone who could log in now: active, on the whitelist, and seen in the app in the last 30 days (`wie_mag`). Checked again at every question and confirmation.
- A direct message, and a mention in the channel of a casus or in a channel that is linked to nothing, is answered in the direct message. A mention in a channel of an initiatief or lead is answered there, see "The bot that acts in a channel".
- A question from a channel brings along what the channel is linked to (only if who asks may see that), the Kamerstuk of the alert and the thread (`omgeving`). It goes in the conversation as quoted data, never in the system prompt.
- A change waits for a check mark under its card, by the person who asked, for 24 hours. A change with a warning (access, publishing, sending, deleting) is refused there: it belongs in the app.
- Mattermost fetches previews of addresses by itself, so every text goes through `voor_mattermost`: only addresses of the app and the government stay links.
- Tests: `tests/test_mattermost_assistent.py`.

### The bot that acts in a channel

In a channel of an initiatief or lead, a linked person who mentions the bot talks to one agent (`services/kanaal_agent.py`, run by `in_kanaal` in `mattermost_assistent.py`). It reads the whole thread with its files, looks up what is known and does what is asked at once.

- Everyone in the channel reads the answer. Its functions only return what belongs to the initiatief of the channel and is visible to who asks. Notes and contacts come along only when every member of the channel is linked and may see the initiatief (`_iedereen_mag_dit_zien`). Anything else goes to the direct message (`vraag_prive`). Keep this in the functions, never only in the prompt.
- It acts through the API routes as who asks. What can be undone happens without a click, and the steps back are kept in `MattermostAntwoord`: who asked clicks ↩️ or says so. Undoing leaves what someone else changed since. A route with a `waarschuwing` is refused: that belongs in the app.
- The line under an answer about what was done is written from what the route answered, never by the model.
- 👀 and "is typing" come at once, and there is one answer per question. A correction changes the answer that stands. For three days the bot takes part in a thread it answered in without a new mention, and may stay silent.
- The thread in Mattermost is the memory. Nothing of its text is stored.
- Someone without a linked account, or with the assistant off, gets the flow below (`anders`).
- The model may be swapped at any time. `services/llm/tool_calls.py` copes with thinking, calls written as text and empty answers. A model that fails is never called "no lead".
- `scripts/bot_eval` holds made-up conversations. `tests/test_kanaal_agent.py` plays them with a scripted model; `uv run python -m scripts.bot_eval.run` plays them with the real one (needs `VLAM_*` and a migrated local database, and rolls everything back). Something that goes wrong in practice becomes a conversation there, with other names.

### Text of others in a message

Everything someone typed goes through `escape_mattermost_prose`, or `escape_mattermost_md` inside the text of a link (`services/mattermost_utils.py`), or `without_mentions` where Mattermost shows no markdown (the title of an attachment with a link). It never puts a backslash before `@` or `~`: that stays visible and the mention still goes off. A zero-width space behind it does stop it. Addresses of pages and people stay as they are. Tests: `tests/test_mattermost_utils.py`.

### What waits for what in the worker

The websocket hands every event to a lane (`_in_de_baan` in `mattermost_websocket_service.py`), so that one message the model thinks about does not hold up the rest. New messages in one channel wait for each other, a reply or a question only for its own thread, and reactions only for those under the same post. At most `_MAX_BEOORDELEN` messages are judged at once. Nothing in the read loop may wait for the model or for Mattermost. Because lanes finish out of order, recovery after a lost connection looks back ten minutes further; `mattermost_post_link.post_id` keeps a message from being read twice.

### A channel and its switches

`SWITCHES` in `repositories/mattermost_channel_link.py` says per scope what a channel can do and what is on from the start; the screen has the same list (`KANAAL_DOET` in `components/mattermost/kanaalDoet.ts`), and another switch is a 400. Linking, changing and unlinking go through `require_can_change_channel` in `core/authority.py`, for the app and for `/bouwmeester`. What a channel hangs on is read with `scope_of`, never with `session.get`.

### The bot that reads along (leads)

`services/mattermost_ingest_service.py` judges every message in a channel of an initiatief. Only when it looks like a lead does `services/lead_onderzoek.py` let the model search in rounds whether it is already known.

- Nobody asks for this and the whole channel reads the outcome. So the functions only read, only within the initiatief of the channel (`leads()`; the worker has no viewer), and the model never names the initiatief.
- What the search returns is a choice and a checked id, never text. The text on the card is written by the first call, which has not seen notes or contacts. Keep it that way when adding a function.
- Every text of others on a card goes through `_kanaaltekst`: no addresses Mattermost fetches, no @channel.
- Files under a message count as its text: `services/mattermost_bestanden.py` reads a screenshot (VLAM only), PDF, Word or mail before the judgement, and after approval the files hang on the lead. VLAM away means another try later, never another model.
- Who tags the bot and gets no lead always gets a card with a check mark to make one anyway, and an answer that could not be read is never called "no lead". Every answer of the model goes through `services/llm/json_answer.py`; an unreadable one is asked again once and counted in the audit log as `llm.antwoord_onleesbaar` (reason, no text).
- A lead only changes after a reaction by a linked, active person who sees the initiatief. The pencil also sets the next action, unless that changed since the card appeared.
- Tests: `tests/test_lead_onderzoek.py`, `tests/test_mattermost_bestanden.py`.

### The weekly message about leads

`services/weekbericht.py`, in the worker: at most one direct message per person per week (Monday morning), only when something waits. Off until an admin sets `LEADS_WEEKBERICHT_ENABLED`.

- This is the only message about leads the bot starts by itself. Something new that asks for attention belongs in it, not in a message of its own.
- It builds up per person: an explanation first, then two weeks with at most two leads that moved recently, then at most three, older ones included. A lead that was asked about stays away for four weeks.
- It reads through `view_as` of the one who gets it, no model is involved, and every part can be turned off at Instellingen (`Person.weekbericht_uit`).
- The answers are links (`/leads?lead=…&antwoord=…`, `useLeadAntwoord`), because Mattermost does not call us when someone clicks a button under a message.
- Tests: `tests/test_weekbericht.py`.

Closing a lead is the column `afgewezen` ("Gesloten" where no casussen are used; `zorg_voor_sluitkolom` adds it the first time). What came of it is `Lead.uitkomst`, and may stay empty. `GET /leads/{id}/stukken` gives the Kamerstukken and news about a lead: its own terms, what was linked by hand, and what its initiatief found that names its organisation.

### Stand-up channels

A channel of an initiatief with `standup_enabled` is followed as a stand-up (`services/standup_service.py`). One VLAM call finds which leads of that initiatief a message is about; the writer gets one direct message with all of them and records it with a reaction (`StandupVoorstel` holds it for a week).

- Nothing is posted in the channel. Without a lead in the message nobody hears anything; then `suggest_leads_enabled`, if that is on, still gets its turn.
- Only the writer is asked and only the writer can answer, with `wie_mag` and the right to see the lead checked again at the click.
- A message of another bot counts only when its heading names exactly one linked account: that is the writer.
- An edited stand-up is read again: the open lines in the same direct message follow the new text, what was answered is not asked again.
- No fixed format: text and attachments go to the model as they are, and it answers with numbers from the list of leads it got.
- Tests: `tests/test_standup.py`.

## Kring, smoelenboek en orgplaat

- **Kring** (`models/kring.py`, `services/kring_service.py`): op het scherm heet dit het smoelenboek van een eenheid (`components/admin/EenheidSmoelenboek.tsx`); het woord kring staat alleen in de code en in de toestemmingstekst van de foto, want die heeft een versie. Eenheden (met subeenheden) plus samenwerkingsverbanden. Lidmaatschap volgt uit huidige plaatsingen en svb-leden op een datum, nooit uit een eigen tabel. Een kring bepaalt wie elkaars foto ziet, het smoelenboek, de ingekorte organisatieboom en het verbergen van beëindigde plaatsingen (`_hide_ended_circle_placements` in `api/routes/people.py`).
- **Foto** (`PersonFoto`, `services/foto_service.py`, `api/routes/smoelenboek.py`): alleen met toestemming op de getoonde tekst; die noemt de kringen met hun onderdelen en heeft een versie (sha256). `PersonFoto.bereik` legt vast voor welke onderdelen (eenheid, svb) de toestemming geldt. Komt er een onderdeel bij, dan zien de nieuwe mensen de foto pas na nieuwe toestemming (`KringScope.gedekt`, `toestemming_actueel`); wie hem al zag, houdt hem. Zichtbaar als de kijker in een gedekt onderdeel zit van een kring waar de persoon in zit; anders 404, gelijk aan geen foto. Pillow hercodeert naar WebP 512px, wat EXIF weghaalt.
- **Mattermost bij een eenheid of svb** (`api/routes/mattermost_lidmaatschap.py`, `services/onboarding_service.py`): een koppeling zet mensen in kanalen en is dus een toekenning van toegang: `require_can_onboard_in_eenheid` in `core/authority.py`, en alleen teams en privékanalen waar de aanroeper zelf in zit (`_Uitdeler`; super admin uitgezonderd). De bot zit ook in de privékanalen van casussen. Iemand toevoegen aan een svb dat aan Mattermost of een kring hangt is dat ook: alleen een lid of super admin (`require_can_add_svb_lid`). Namen van privékanalen ziet alleen wie erin zit.
- **Onboarding** (`core/onboarding.py`): `/auth/status` rekent de open stappen elke minuut opnieuw uit. `OnboardingGate` toont de wizard alleen bij het openen; komt er later een stap bij (team goedgekeurd), dan staat die in `OnboardingBanner`, zodat niemand werk kwijtraakt. Wie al geplaatst is, krijgt geen teamvraag. `foto_herinnering` is de ene herinnering in het smoelenboek en vervalt na *Niet meer tonen*. `klopt_dit` vraagt wie er al was één keer om functie en leidinggevende; een verkeerde leidinggevende is een melding aan de systeembeheerders, nooit een wijziging, want leiding geeft rechten. Tests: `tests/test_onboarding_flow.py`.
- **App op de telefoon** (`services/app_gebruik.py`, `utils/installApp.ts`): `Person.app_geopend_op` is alleen de laatste dag waarop iemand de geïnstalleerde app op een telefoon opende, zodat de stap `app` niet blijft vragen. Nooit een toestel of geschiedenis, na 90 dagen gewist door de worker, en alleen te zien voor de persoon zelf (Instellingen) en een super admin (Beheer > Rollen). Wat erover gezegd wordt staat in `appGebruik.ts`. De stap is een aanrader: op zichzelf staat hij in `OnboardingBanner` en opent hij nooit de wizard.
- **Naam**: geen toestemming, wel `Person.alleen_rol_tonen` (alleen rol op de orgplaat) en `privacykeuze_at` (onboarding-stap `naam_en_foto` gezien).
- **Orgplaat** (`OrgPlaat`, `schema/org_plaat.py`, `services/orgplaat_service.py`): de layout bewaart vakken, lijnen en bijschriften; namen komen live uit Person via `ref`. Een lijnpad is een sjabloon met alleen `A.`/`B.`-velden en rekenkunde (`check_path_template`). Bevroren platen wijzigt alleen een super admin met notitie. De editor (`/orgplaat/:slug/bewerken`, `pages/OrgPlaatEditPage.tsx`) werkt via pure functies in `components/orgplaat/editModel.ts` en slaat op met `PUT /orgplaten/{slug}`; `basis_sha256` geeft 409 als een ander intussen opsloeg. Elke wijziging bewaart een `OrgPlaatVersie` (`bewaar_versie`, overgeslagen als de nieuwste versie gelijk is); bron `nldd-org` is geschiedenis van vóór Bouwmeester. Rechten `orgplaat:read`/`orgplaat:edit` via de systeemrollen `orgplaat_lezer`/`orgplaat_bewerker`; lezen ook door een plaatsing in of onder een eenheid in `OrgPlaatToegang` (`_leest_orgplaten` in `core/permissions.py`, alleen een super admin wijzigt die lijst, tests in `test_orgplaat_toegang.py`).
- **Namen op de plaat**: met een rol groot, zonder rol klein (`render.ts`, `setRole` in `editModel.ts`). De grootte is nergens los in te stellen. Een te lange ondertekst of kaarttitel breekt `render.ts` zelf af, de opgeslagen tekst blijft heel. Klein staat iemand met de voornaam (`plaat_namen`, met een initiaal als twee mensen zo heten), nooit voluit. Wat dan nog te breed is, tekent `fit` in `render.ts` kleiner. Volgen maakt de plaat nooit kaler: wie naar een ander vak gaat, houdt rol, werkgever en schrijfwijze. Wie in een team zit en in de eenheid erboven, staat alleen bij het team, ook wie leidt. De stip is de werkgever (`in_dienst_bij`), ook bij wie gekoppeld is maar buiten de kring staat (`_met_werkgever`), de rol de `functietitel` van de plaatsing.
- **Orgplaat volgt de organisatie** (`services/orgplaat_volgt.py`, herkennen in `orgplaat_herken.py`): de organisatie is de enige waarheid. De nieuwste gedateerde plaat die niet bevroren is, wordt bij het lezen bijgewerkt (`volg_plaat`): mensen, rollen, teamnamen en een vak voor elke eenheid in de kring zonder vak. Lezen schrijft niets; `PUT`, een nieuwe plaat en bevriezen leggen de stand vast. Een vak staat voor een eenheid of svb via `ref` (`eenheid:`/`svb:`), anders herkend; `los` is alleen tekening. Een losse naam blijft staan tot die persoon in de organisatie staat. Wie de kring verlaat voor een organisatie met een eigen vak op de plaat, staat daarna daar (`_vertrokken`); verder vult de plaat buiten de kring niemand in. "Zonder plek" telt op deze plaat wie nu in de kring zit, niet op de peildatum. `GET …/bron` geeft in `vakken` wat vanzelf volgt, en de editor laat dat niet wijzigen. Bouw geen scherm dat de plaat en de organisatie vergelijkt of namen los koppelt. Tests: `test_orgplaat_volgt.py`, `test_orgplaat_herken.py`.
- **Weergaven van Organisatie** (`components/organisatie/OrganisatieWeergaven.tsx`, `hooks/useOrganisatieWeergaven.ts`): eenheden, mensen, samenwerking en orgplaat zijn één plek in de navigatie. De route-omlijsting toont de keuze, alleen met wat iemand mag zien; de paden bleven `/organisatie`, `/people`, `/samenwerkingsverbanden` en `/orgplaat`. Mensen (`MensenPage.tsx`, `utils/mensen.ts`) is het smoelenboek en de lijst van iedereen samen: wie in een kring zit begint daar met gezichten, samen met de organisaties waar die zelf bij hoort (`GET /organisatie/mijn`, `mijn_organisaties` in `services/werkgever.py`: waar iemand werkt en wie de werkgever is, geeft geen rechten). De regel `EigenOfAlles` zegt dat en opent de hele overheid, hetzelfde bij de eenheden (`heleOverheid` in `store/ui.ts`); niets gevonden zoekt vanzelf verder in de rest. `/smoelenboek` stuurt door. `?eenheid=` gaat mee tussen eenheden, mensen en orgplaat; een vak op de plaat kent zijn eenheid via `eenheid_id`. Een pad dat onder een andere plek valt, staat in `PARENTS` (`utils/navigation.ts`). Platen uploaden kan niet meer; een nieuwe gedateerde plaat en de kijkers (`ToegangModal`) staan in het menu van de orgplaat.
- **Weergaven van Kamer** (`components/parlementair/KamerWeergaven.tsx`): dezelfde vorm voor Kamerstukken (`/parlementair`) en Debatten (`/debatten`).
- **Geen echte platen in deze repo**: geen namen, werkgevers of ABD-lijst, ook niet in fixtures.
- **Mattermost-lidmaatschap** (`MattermostLidmaatschap`, `services/onboarding_service.py`): team en kanalen per eenheid (erft naar beneden) of svb. `sync_mattermost_stil` draait na plaatsing goedkeuren of rechtstreeks plaatsen, svb-lid toevoegen en Mattermost koppelen; voegt alleen toe, verwijdert nooit. Koppelen op e-mail (`koppel_op_email`) alleen als `login_email_is_verified` het adres aan de Mattermost-kant vertrouwt; anders alleen met de code.

## Syncs with outside sources

Ten sources fill organisations and people (TOOI, the register, RIO, organograms, the Chambers, the cabinet, ABD appointments, Wikidata, two fixed lists). They all run the same way, in `services/syncs/`:

- **A source** is a `SyncSource` in `syncs/registry.py`: `fetch` reads and changes nothing, `apply` writes what was read and never commits. To add one: write a module with those two, add it there with its limits and a Dutch `naam` and `gebruik`, and test the parser on made-up input. Schedule, guards, record and screen follow.
- **The runner** (`syncs/runner.py`) fetches, checks the size, applies in a savepoint, checks how much would end or be added, commits, and always writes a `SyncRun`, also when nothing changed. Too little or too much is `held`: nothing is written, super admins hear it once, and someone may choose "Toch verwerken" (`forced`). Below `min_size` not even that. A failed run is tried again by itself, and a good one settles the notifications about it (`resolve_sync_alerts`, which goes by the title); admins hear of it only when it has failed for a day (`TELL_AFTER`), and read the cause at Beheer > Bronnen.
- **The schedule** (`syncs/schedule.py`) is in the database, so a deploy does not run everything again. Only the worker runs a source; the API puts a `SyncRun` in the queue.
- A source never changes or ends what someone entered by hand, except filling an empty field, or joining a new double ministry (`auto_merge_ministeries.py`). An older open conflict waits for a person.
- The organogram sync never makes again what was moved, renamed or ended in the app, because the site runs months behind a reorganisation. It knows that from the history of names and places.
- Of the sources only TOOI decides whether a ministry still exists; what someone ended or took up again by hand stands. A dissolved one ends by itself once nothing but its ministers hangs on it; otherwise the sync says what does (`_wat_eraan_hangt`). Whenever TOOI ends an eenheid, the `unit_manager` roles on it end on the same day, so that one does not hold a ministry back; other roles do. They do not come back if TOOI takes the eenheid up again. The cabinet sync moves the ministers to the ministry in `PORTEFEUILLE_MINISTERIE` and never brings a ministry back.
- A name from a public source never lands on someone with an address or an account (`syncs/persons.py`): a placement gives rights.
- Parsers look at the meaning (links, headings, text), not at class names, and give nothing when they recognise nothing. Then the runner holds it. Do not catch that yourself.
- **Someone who left** (`services/vertrek.py`, Beheer > Te beoordelen): news and the cabinet page also say who is gone or succeeded. A sync ends its own placement then. For someone entered by hand it only leaves a signal (a `PendingReconciliation` with `resource_type="person"`); an admin confirms it, and then the placement and the `unit_manager` role end. It matches on first and last name, which is enough for a question to a person and never for a change.
- A placement from the news starts on its day, not before: the old function holds until then.
- Where an eenheid hangs is `OrganisatieEenheid.parent_id`, for every list, count and right. `OrganisatieEenheidNaam` and `OrganisatieEenheidParent` hold only names and places that are over, never the present one.
- Name, place, type, abbreviation and end of an eenheid change only through `change_eenheid` (`repositories/eenheid_changes.py`), for the app and for a sync (`by_sync=True`). It writes the history (`periods` reads it) and remembers in `OrganisatieEenheid.by_hand` what someone changed on a TOOI row; a sync leaves that until TOOI says the same. Tests: `test_eenheid_changes.py`, which also fails on a direct write.
- The Senate comes from eerstekamer.nl (`services/eerste_kamer.py`), because the list of the Tweede Kamer is not kept up. That site answers 429 quickly, so a member's own page is read only once, slowly. More than 75 or fewer than 70 names is held.
- `tooi_sync_log` says what changed, `sync_run` that it ran. By hand: `uv run python scripts/run_sync.py <bron...>|all [--force]`.
- Tests: `test_sync_runner.py`, `test_sync_sources.py`, `test_admin_sync.py`, `test_vertrek.py`, and one file per larger source.

## Seed data and PII

Person data in the seed script is **not** stored in git as plaintext. Instead:

- `backend/scripts/seed_persons.json` — plaintext person data, **gitignored**
- `backend/scripts/seed_persons.json.age` — age-encrypted version, **committed**
- The seed script (`backend/scripts/seed.py`) loads from the JSON file. If missing, it generates placeholder persons with a warning.

### Working with seed person data

```bash
just decrypt-seed    # Decrypt .age → .json (needs ~/.age/key.txt)
just encrypt-seed    # Encrypt .json → .age (uses public keys from justfile)
```

To edit person data: decrypt, edit the JSON, re-encrypt, commit the `.age` file.

### New developer setup

1. `brew install age`
2. `age-keygen -o ~/.age/key.txt` — send the public key to a team member
3. Team member adds your public key to `encrypt-seed` in `justfile` and re-encrypts
4. `just decrypt-seed` to get the person data
5. `just reset-db` works without decryption too (uses placeholder persons)

## Access whitelist

Production access is restricted to whitelisted email addresses stored in the `whitelist_email` database table, managed via the admin UI (Beheer > Mensen > Toegang).

- Backend module: `bouwmeester/core/whitelist.py` — cache refreshed at startup and on whitelist changes, enforced in `AuthRequiredMiddleware` (all API routes) and `auth_status()` (friendly frontend response)
- When the whitelist table is empty, all emails are allowed in local dev. With OIDC configured only super admins get in then
- Non-whitelisted users can request access via the AccessDeniedPage, only for the address they just logged in with; admins approve/deny from Beheer > Te beoordelen

## Authorization patterns

### Who sees what (`core/visibility.py`)

Fixed rule: everything is limited to what the person may see. One module enforces it for every ORM query of a request (lists, details, counts, exports, joins, loaded relations, chat tools), so a route cannot forget it.

- `bind_viewer` ties the person to the database session, on every router in `api/routes/__init__.py` except the four in `_NO_VIEWER`. A query on a restricted table without a viewer raises. Code that acts for a person outside a route (Mattermost commands) calls `view_as(db, person)`.
- `_RULES` has one rule per model. A model that hangs on another one follows it (`_follows`). `OPEN_MODELS` names the tables every logged-in person may read, with the reason. A model in neither fails `tests/test_visibility.py`.
- Hidden is the same as not there: absent from a list, `null` as a relation, 404 as a detail (never 403). A visible row can point at a hidden one, so a response must cope with an id whose relation is `null`.
- Looking past the rules (is this slug taken, move everything along) is `with unrestricted(session, "reason")`, or `unrestricted_db("reason")` as dependency. Keep the block small and never return what it finds without thinking about who reads it.
- No raw SQL on a restricted table in a request: `text()` raises. Use the models. Bulk `update()`/`delete()` statements are not filtered: fetch the row first.
- The worker and the scripts have no viewer and see everything. What goes to a person is checked for the *recipient*: `NotificationService.send` is the only way to notify someone. `about=` names the rows whose text is in the message (default: the linked task, lead or node); who may not see them gets the neutral `when_hidden` text without links, or nothing. For anything else that goes out, ask `seen_by(db, person_id, things)`. A stored notification follows its task, else its lead, else its node, so it disappears with the right to see that.
- A Mattermost channel has its own members, whom Bouwmeester does not check: the shared Kamerstukken channel therefore gets no node titles.
- `tests/test_visibility.py` fills every table with hidden rows (`tests/secret_world.py`) and calls every route and chat tool as an outsider. A new route is covered without writing a test.

### Per route

`AuthRequiredMiddleware` enforces authentication on `/api/*`. The rules above decide what a person sees; the helpers below narrow a list to a context, give a clear error, and decide about **changing** things:

- **List endpoints** filter on `org_ctx`: pass `org_ctx: OrgContext = Depends(get_org_context)` to the route and `apply_org_filter(stmt, Model.organisatie_eenheid_id, org_ctx)` in the repo.
- **Detail endpoints** check scope: `await check_resource_org_scope(db, "<resource_type>", id, org_ctx)`.
- **Mutations** also need a permission gate: `_perm=Depends(require_permission("<perm>"))` plus `check_org_scope(eenheid_id, org_ctx)` on any incoming `organisatie_eenheid_id`.
- **Modules per eenheid** (`repositories/eenheid_module.py`) take permissions away: off applies to everything below. `DEFAULT_OFF_MODULES` (Opdrachten) is also off where nobody turned it on, for an eenheid or one above it; a super admin always sees everything.
- **Tenant-wide-by-design** endpoints (`tags`, `organisatie`-chart, `edge-types`, `roles`) are intentionally readable by every authenticated user. Whitelist them in `backend/tests/test_route_authorization_inventory.py`.

The inventory test fails CI on any new GET `/api/*` route that lacks an authz dependency, so adding a list-endpoint without `apply_org_filter` is impossible without an explicit whitelist or known-debt entry.

### Authority over grants (`core/authority.py`)

Anything that changes *who has access to what* goes through a `require_can_*` guard in `core/authority.py`, never through `require_permission` + `check_org_scope`: placements, naming a manager, moving or dissolving an eenheid, assigning or revoking roles, deciding placement requests, editing a person (emails are identity), granting resource roles. REST routes and chat tools call the same guards.

- A role on an eenheid applies to everything below it (`rights_on_eenheid`). Seeing an eenheid never implies authority over it.
- Nobody grants themselves a role; nobody decides their own placement request.
- A placement and an address together are a login with rights, in whichever order they come. Someone with an address is placed inside the organisation only by a manager, and an address on someone for whom access is waiting (`has_access_waiting`) is for a manager too. Contacts outside it stay open to `people:update`.
- **Leads**: everyone who sees a lead may edit it. Deleting, merging, moving it to another initiatief and anything that ends up on the public page go through `require_can_decide_on_lead`: a contributor or eigenaar of the initiatief, or for a lead without one who is assigned, brought it in or has a role on it. Taking it off the page is for everyone who sees it. Tests: `tests/test_lead_rights.py`.
- **Nodes and opdrachten without an eenheid**: deleting is for the maker (`created_by_id`, set from the logged-in person, empty for an import) or a right that holds for the whole organisation (`require_can_delete`, in practice a super admin); editing is open. Nodes made in the app have no eenheid. On screen: `canDeleteOf` in `usePermissions`. Tests: `tests/test_delete_shared.py`.
- **A new login for an existing profile** (`services/login_koppeling.py`): a profile hangs on `Person.oidc_subject`, never on an address. Who had a profile names the old address in the access request; only a super admin sees which profiles it may be and links one (`koppel_person_id`). The old login then stops and its address leaves the whitelist. An address is only a hint, and the one who asks never hears whether a profile exists. Two profiles already: merge the old one into the new one, never the other way around, because the login of a source is lost. Tests: `tests/test_login_koppeling.py`.
- App configuration: secrets and anything that decides where data goes (`_CONNECTS` in `api/routes/admin.py`) only by a super admin, and so is an unencrypted database export.
- A passkey logs in only who logged in through the identity provider within 30 days.
- Tenant-wide actions (syncs, merges) use `require_system_permission`, not `require_permission`.
- Tree walks (`repositories/org_tree.py`) read `OrganisatieEenheid.parent_id`; internal org types live in `INTERNAL_EENHEID_TYPES`.
- Tests: `tests/test_grant_authority.py`, built on `tests/factories.py`.

### Personal API keys (`core/personal_api_key.py`)

Anyone can make a `bmp_` key at Instellingen; a program then reads as that person, through the same visibility rules. Agents keep their own `bm_` key, which may write.

- `AuthRequiredMiddleware` lets a key through for `GET` on the paths in `READABLE` only. A new route is closed to keys; add it there on purpose, never files, exports, photos, messages, amounts, rights or admin.
- `GET /api/parlementair/stukken?sinds=` is made for such a program: what is new since a moment (found, imported or newly linked), with the initiatieven and leads each stuk belongs to. `_links()` in `repositories/parlementair_item.py` reads the links through the visibility rules, so a hidden link does not even make a stuk new. Tests: `tests/test_parlementair_stukken.py`.
- The transaction of a key is read-only, so a `GET` that writes answers 500 for a key.
- A key works 90 days, and only while its person `could_log_in_now` (active, whitelisted, logged in within 30 days). Using a key never counts as being seen. `GET /api/api-keys/current` tells a key both dates; a 401 never says why.
- Merging persons deletes the keys of the source: they would start reading with other rights.
- Tests: `tests/test_personal_api_key.py`.

### The agent that updates the organisation (`core/organisation_agent.py`)

An agent (`bm_` key) with the system role `organisatie_agent` changes the tree and the people in it, everywhere, under its own name in the audit log.

- Its key opens only the routes in `ALLOWED`, checked in `AuthRequiredMiddleware`. A new route is closed to it; add it there on purpose, never deleting, merging, roles or addresses. It also reads the kringen and the orgplaten. The limit stays after the role ends.
- `updates_organisation` in `core/authority.py` is the other half: no managers, nobody with an account or address (a placement gives rights, same line as the syncs), no eenheid from a register, and dissolving only what is empty.
- What it may not do itself it files as a proposal (`services/organisatie_voorstellen.py`): a placement (new, changed, ended, removed), a name or functie, a manager or none, an email address. A super admin decides, never an agent with that role and never through the assistant. What is about a placement a super admin can hand to who leads the eenheid (`geef_door`, `can_decide_on_proposal` in `core/authority.py`): that person gets a notification, sees only those, and can do nothing with it that they could not do by hand. A functie, naam, manager or address cannot be handed over, nor what is about that person. A correction goes to the super admins again. Approving runs the function of the ordinary route as who approves. A proposal never changes: a correction replaces it, the agent can take its own open ones back (`POST …/intrekken`, in the audit log), and one about something that changed since (`was`) is refused and stays open. An address goes on the profile only, never on the whitelist; who decides sees whether it is already there. The text on screen is `voorstelTekst.ts`: the title says what really happens ("gaat weg uit" only for who leaves, see `andere_plekken`), the line under it what stays. About another agent it may propose a placement, about itself nothing. Merging and deleting people or eenheden stay out of it. Tests: `tests/test_organisatie_voorstellen.py`.
- Only a super admin gives the role, and only to an agent. A person who has it gets nothing from it (`build_permission_context`).
- Tests: `tests/test_organisation_agent.py`.

### Testing rights locally

Local dev has no identity provider. Without a pick in the header's person picker every request is allowed; after picking someone, the backend (dev mode only, via the `bm_dev_person` cookie) runs every request with that person's real roles and memberships. `just seed` gives managers, `ministry_admin`s, editors and viewers across a real tree to pick from.

## Pull requests

- Always branch from the latest remote main: `git fetch origin && git checkout -b <branch> origin/main`
- Do **not** merge PRs automatically, even when CI is green. After CI passes, critically review your own diff (correctness, edge cases, missing tests, style) and present your findings to the user. The user may request changes — expect one or more review rounds.
- Only merge when the user explicitly says so (e.g. "merge it", "looks good, merge").
- Use squash merge with `--delete-branch` by default.
- A deploy is done when the site says so: `docker.yml` asks `/api/health/version` and `/version.txt` until they give the new commit, and fails after ten minutes. The frontend is ordered only once the backend is live, so a screen never runs ahead of its API. ZAD itself says "succeeded" also when it could not fetch the image.
- A deploy only builds and orders what changed (`.github/scripts/plan-deploy.sh`): the version of an image is the last commit that touched it, so backend and frontend mostly have another one. What changes often goes in a late, small layer of the Dockerfile; the packages never share a layer with the code. The image cache of ZAD holds 80 GB for everyone, and full means nobody can deploy.

## Database

- PostgreSQL 16, connection via Docker Compose on `localhost:5432`
- Credentials: `bouwmeester` / `bouwmeester` / `bouwmeester` (user/password/db)
- Migrations run locally via `uv` (not inside Docker), connecting to localhost
- One alembic head. `backend/bouwmeester/migrations/HEAD` holds the id of the last migration (`just migration` writes it, `just migration-head` after writing or moving one by hand), so a second PR with a migration gets a merge conflict. Solve it by merging main, pointing your `down_revision` at the migration that is there now, and running `just migration-head`; never by keeping both lines. `tests/test_migration_heads.py` checks it, and so does the deploy.
- Production keeps its tables in a schema of its own (`DATABASE_SCHEMA`), not in `public`. Never name `public` in SQL: use `current_schema()` or `'<table>'::regclass`, and give every engine `connect_args` from `core/database.py`. The tests run in such a schema too. Tests: `tests/test_database_schema.py`.
- DB may not always be running — use `just up` or `docker compose up -d db` first
