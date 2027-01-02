// Node Types: the same set as NodeType in backend/bouwmeester/schema/corpus_node.py,
// which refuses any other.
export enum NodeType {
  DOSSIER = 'dossier',
  DOEL = 'doel',
  INSTRUMENT = 'instrument',
  BELEIDSKADER = 'beleidskader',
  MAATREGEL = 'maatregel',
  POLITIEKE_INPUT = 'politieke_input',
  PROBLEEM = 'probleem',
  EFFECT = 'effect',
  BELEIDSOPTIE = 'beleidsoptie',
  BRON = 'bron',
}

export const NODE_TYPE_LABELS: Record<NodeType, string> = {
  [NodeType.DOSSIER]: 'Dossier',
  [NodeType.DOEL]: 'Doel',
  [NodeType.INSTRUMENT]: 'Instrument',
  [NodeType.BELEIDSKADER]: 'Beleidskader',
  [NodeType.MAATREGEL]: 'Maatregel',
  [NodeType.POLITIEKE_INPUT]: 'Politieke Input',
  [NodeType.PROBLEEM]: 'Probleem',
  [NodeType.EFFECT]: 'Effect',
  [NodeType.BELEIDSOPTIE]: 'Beleidsoptie',
  [NodeType.BRON]: 'Bron',
};

/** Dutch plural forms for node type labels. */
export const NODE_TYPE_LABELS_PLURAL: Partial<Record<NodeType, string>> = {
  [NodeType.PROBLEEM]: 'problemen',
  [NodeType.DOEL]: 'doelen',
  [NodeType.BELEIDSOPTIE]: 'beleidsopties',
  [NodeType.BELEIDSKADER]: 'beleidskaders',
  [NodeType.INSTRUMENT]: 'instrumenten',
  [NodeType.MAATREGEL]: 'maatregelen',
  [NodeType.EFFECT]: 'effecten',
};

export const NODE_TYPE_COLORS: Record<NodeType, EntityColor> = {
  [NodeType.DOSSIER]: 'lintblauw',
  [NodeType.DOEL]: 'groen',
  [NodeType.INSTRUMENT]: 'paars',
  [NodeType.BELEIDSKADER]: 'geel',
  [NodeType.MAATREGEL]: 'hemelblauw',
  [NodeType.POLITIEKE_INPUT]: 'roze',
  [NodeType.PROBLEEM]: 'rood',
  [NodeType.EFFECT]: 'mosgroen',
  [NodeType.BELEIDSOPTIE]: 'violet',
  [NodeType.BRON]: 'oranje',
};

/**
 * A node type's color as a CSS value: step 500 is the full tone (accent bars,
 * edges, dots), step 50 the pale tint behind a label in that tone. The graph
 * views paint from this instead of keeping a second table next to
 * NODE_TYPE_COLORS, so a node looks the same in a badge, a modal and a graph.
 */
export function nodeTypeColor(type: NodeType, step: EntityColorStep = 500): string {
  return entityColorVar(NODE_TYPE_COLORS[type] ?? 'coolgray', step);
}

export const BRON_TYPE_LABELS: Record<string, string> = {
  rapport: 'Rapport',
  onderzoek: 'Onderzoek',
  wetgeving: 'Wetgeving',
  advies: 'Advies',
  opinie: 'Opinie',
  beleidsnota: 'Beleidsnota',
  evaluatie: 'Evaluatie',
  overig: 'Overig',
};

export const INSTRUMENT_TYPE_LABELS: Record<string, string> = {
  wetgeving: 'Wetgeving',
  subsidie: 'Subsidie',
  voorlichting: 'Voorlichting',
  handhaving: 'Handhaving',
  overig: 'Overig',
};

// Node Status
export enum NodeStatus {
  CONCEPT = 'concept',
  ACTIEF = 'actief',
  GEPAUZEERD = 'gepauzeerd',
  AFGEROND = 'afgerond',
  GEKOZEN = 'gekozen',
  AFGEWEZEN = 'afgewezen',
}

export const NODE_STATUS_LABELS: Record<NodeStatus, string> = {
  [NodeStatus.CONCEPT]: 'Concept',
  [NodeStatus.ACTIEF]: 'Actief',
  [NodeStatus.GEPAUZEERD]: 'Gepauzeerd',
  [NodeStatus.AFGEROND]: 'Afgerond',
  [NodeStatus.GEKOZEN]: 'Gekozen',
  [NodeStatus.AFGEWEZEN]: 'Afgewezen',
};

// Beleidskompas progress (returned for dossier nodes)
export interface BeleidskompasProgress {
  completed_steps: number;
  total_steps: number;
}

// Financial summary (returned for instrument nodes)
export interface FinancieelSummary {
  begrotingsjaar: number;
  totaal_budget: number;
  totaal_gerealiseerd: number;
}

// Corpus Node
export interface CorpusNode {
  id: string;
  title: string;
  node_type: NodeType;
  description?: string;
  status?: string;
  organisatie_eenheid_id?: string | null;
  metadata?: Record<string, unknown>;
  geldig_van?: string | null;
  geldig_tot?: string | null;
  created_by_id?: string | null;
  created_at: string;
  updated_at: string;
  edge_count?: number;
  beleidskompas_progress?: BeleidskompasProgress | null;
  financieel_summary?: FinancieelSummary | null;
}

export interface CorpusNodeCreate {
  title: string;
  node_type: NodeType;
  description?: string;
  status?: string;
  metadata?: Record<string, unknown>;
  geldig_van?: string | null;
  /** Only used when node_type is 'instrument'; sets Instrument.type. */
  instrument_type?: string;
}

export interface CorpusNodeUpdate {
  title?: string;
  description?: string | null;
  status?: string;
  metadata?: Record<string, unknown>;
  geldig_tot?: string | null;
  wijzig_datum?: string | null;
}

export interface NodeTitleRecord {
  id: string;
  title: string;
  geldig_van: string;
  geldig_tot?: string | null;
}

export interface NodeStatusRecord {
  id: string;
  status: string;
  geldig_van: string;
  geldig_tot?: string | null;
}

// Edges
export interface Edge {
  id: string;
  from_node_id: string;
  to_node_id: string;
  edge_type_id: string;
  weight?: number;
  description?: string;
  created_at: string;
  from_node?: CorpusNode;
  to_node?: CorpusNode;
}

export interface EdgeCreate {
  from_node_id: string;
  to_node_id: string;
  edge_type_id: string;
  description?: string;
}

// Tasks
export enum TaskStatus {
  OPEN = 'open',
  IN_PROGRESS = 'in_progress',
  DONE = 'done',
  CANCELLED = 'cancelled',
}

export enum TaskPriority {
  KRITIEK = 'kritiek',
  HOOG = 'hoog',
  NORMAAL = 'normaal',
  LAAG = 'laag',
}

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  [TaskStatus.OPEN]: 'Open',
  [TaskStatus.IN_PROGRESS]: 'In uitvoering',
  [TaskStatus.DONE]: 'Afgerond',
  [TaskStatus.CANCELLED]: 'Geannuleerd',
};

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  [TaskPriority.KRITIEK]: 'Kritiek',
  [TaskPriority.HOOG]: 'Hoog',
  [TaskPriority.NORMAAL]: 'Normaal',
  [TaskPriority.LAAG]: 'Laag',
};

export const TASK_PRIORITY_COLORS: Record<TaskPriority, EntityColor> = {
  [TaskPriority.KRITIEK]: 'rood',
  [TaskPriority.HOOG]: 'oranje',
  [TaskPriority.NORMAAL]: 'lintblauw',
  [TaskPriority.LAAG]: 'coolgray',
};

export interface TaskOrgEenheidSummary {
  id: string;
  naam: string;
  type: string;
}

export interface TaskSubtask {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  assignee?: { id: string; naam: string; is_agent: boolean };
  due_date?: string;
  order?: number;
  work_type?: string;
}

export interface TaskOpdrachtSummary {
  id: string;
  titel: string;
  type: string;
  status: string;
}

export interface Task {
  id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_date?: string;
  assignee_id?: string;
  assignee?: Person;
  organisatie_eenheid_id?: string;
  organisatie_eenheid?: TaskOrgEenheidSummary;
  parent_id?: string;
  parlementair_item_id?: string;
  opdracht_id?: string;
  opdracht?: TaskOpdrachtSummary;
  subtasks?: TaskSubtask[];
  node_id?: string | null;
  node?: CorpusNode;
  casus_id?: string | null;
  casus?: TaskCasusSummary | null;
  issue_id?: string | null;
  /** De vraag waar de taak onder hangt; bij een vraag zonder casus komt het initiatief hiervandaan. */
  issue?: { id: string; title: string; casus_id: string | null; initiatief_id: string | null } | null;
  order?: number;
  work_type?: string;
  created_at: string;
  updated_at: string;
}

export interface TaskCasusSummary {
  id: string;
  title: string;
  fase: string;
  /** Het initiatief van de casus: bepaalt wie op de taak te kiezen is. */
  initiatief_id?: string | null;
}

/** Eén taak in de backlog, als kaartje op het mini-kanban van zijn issue. */
export interface BacklogTask {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_date?: string | null;
  order?: number | null;
  assignee_id?: string | null;
  assignee?: Person | null;
  /** Aantal opmerkingen: hoe besproken de taak is. */
  comment_count: number;
  created_at: string;
}

/**
 * Wat de blokken Naar buiten en Onderzoeksverslag van een vraag nodig hebben.
 * Een BacklogIssue voldoet, en het overzicht in de tab Updates ook.
 */
export type VraagVoorBuiten = Pick<
  BacklogIssue,
  'id' | 'casus_id' | 'initiatief_id' | 'is_onderzoeksvraag' | 'status' | 'public_title' | 'public_answer' | 'published_at'
>;

/** Eén issue in de backlog van een initiatief, met zijn casus en taken. */
export interface BacklogIssue {
  id: string;
  /** Leeg: een vraag van het initiatief, zonder casus. */
  casus_id: string | null;
  casus: TaskCasusSummary | null;
  initiatief_id?: string | null;
  title: string;
  status: IssueStatus;
  is_onderzoeksvraag: boolean;
  assignee_id?: string | null;
  assignee?: { id: string; naam: string; is_agent: boolean } | null;
  toelichting?: string | null;
  sort_order: number;
  /** Afgevinkte DoD-eisen bij het afronden. */
  dod_checked: string[];
  /** Het antwoord, interne versie: voor het team. De externe versie is public_title en public_answer. */
  antwoord?: string | null;
  /** Naar buiten: de publieke vraag, het antwoord, en wanneer vrijgegeven. */
  public_title?: string | null;
  public_answer?: string | null;
  published_at?: string | null;
  tasks: BacklogTask[];
  created_at: string;
}

export interface BacklogLosseTaak extends BacklogTask {
  casus_id: string;
  casus: TaskCasusSummary;
}

export interface BacklogResponse {
  issues: BacklogIssue[];
  losse_taken: BacklogLosseTaak[];
}

export interface TaskCreate {
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  due_date?: string;
  assignee_id?: string;
  organisatie_eenheid_id?: string;
  parent_id?: string;
  parlementair_item_id?: string;
  opdracht_id?: string;
  /** Een taak hangt aan een corpus-node of aan een casus, zie backend ck_task_anchor. */
  node_id?: string;
  casus_id?: string;
  issue_id?: string;
  work_type?: string;
}

export interface TaskUpdate {
  title?: string;
  description?: string | null;
  /** Alleen voor een taak buiten een casus: de node waar ze aan hangt. */
  node_id?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  due_date?: string | null;
  assignee_id?: string | null;
  organisatie_eenheid_id?: string | null;
  parent_id?: string | null;
  opdracht_id?: string | null;
  work_type?: string | null;
  issue_id?: string | null;
}

export interface EenheidPersonTaskStats {
  person_id: string;
  person_naam: string;
  open_count: number;
  in_progress_count: number;
  done_count: number;
  overdue_count: number;
}

export interface EenheidSubeenheidStats {
  eenheid_id: string;
  eenheid_naam: string;
  eenheid_type: string;
  open_count: number;
  in_progress_count: number;
  done_count: number;
  overdue_count: number;
}

export interface EenheidOverviewResponse {
  unassigned_count: number;
  unassigned_no_unit: Task[];
  unassigned_no_unit_count: number;
  unassigned_no_person: Task[];
  unassigned_no_person_count: number;
  by_person: EenheidPersonTaskStats[];
  by_subeenheid: EenheidSubeenheidStats[];
  eenheid_type: string;
}

// Organisatie Eenheid
export interface OrganisatieEenheid {
  id: string;
  naam: string;
  type: string;
  parent_id?: string | null;
  /** What it is a part of, in short: "NLDD". Shown through `eenheidNaam`. */
  onderdeel_van?: string | null;
  /** Who lead it, longest first. */
  managers?: Person[];
  beschrijving?: string | null;
  afkorting?: string | null;
  website?: string | null;
  kvk_nummer?: string | null;
  tooi_uri?: string | null;
  tooi_organisatiesoort?: string | null;
  oin?: string | null;
  fte_aantal?: number | null;
  bron?: 'handmatig' | 'tooi' | 'synthetisch' | 'organogram_scrape' | 'fcc_import';
  geldig_van?: string | null;
  geldig_tot?: string | null;
  created_at: string;
  /** Who employs the people here unless said otherwise. Only for one eenheid (`GET /organisatie/{id}`). */
  werkgever?: Werkgever | null;
}

export interface OrganisatieEenheidTreeNode extends OrganisatieEenheid {
  children: OrganisatieEenheidTreeNode[];
  personen_count: number;
  /** Everyone in this eenheid or below it, each person once. */
  personen_totaal?: number | null;
  /** Employed in this branch and working outside it; not in the numbers above. */
  personen_elders?: number | null;
  children_count?: number;
  has_children?: boolean;
}

export interface OrganisatieEenheidCreate {
  naam: string;
  type: string;
  parent_id?: string | null;
  manager_id?: string | null;
  beschrijving?: string | null;
  afkorting?: string | null;
  website?: string | null;
  kvk_nummer?: string | null;
  geldig_van?: string | null;
}

export interface OrganisatieEenheidUpdate {
  naam?: string;
  type?: string;
  parent_id?: string | null;
  /** One by one: who is not named here stays. */
  add_manager_ids?: string[];
  remove_manager_ids?: string[];
  beschrijving?: string | null;
  afkorting?: string | null;
  website?: string | null;
  kvk_nummer?: string | null;
  geldig_tot?: string | null;
  wijzig_datum?: string | null;
}

export interface OrgNaamRecord {
  id: string;
  naam: string;
  geldig_van: string;
  geldig_tot?: string | null;
}

export interface OrgParentRecord {
  id: string;
  parent_id: string;
  geldig_van: string;
  geldig_tot?: string | null;
}

export interface OrgManagerRecord {
  id: string;
  manager_id?: string | null;
  manager?: Person | null;
  geldig_van: string;
  geldig_tot?: string | null;
}

/** An organisation I belong to, by where I work or who employs me. */
export interface MijnOrganisatie {
  id: string;
  naam: string;
  /** False for a ministry that only employs me: then only the ministry itself. */
  geheel: boolean;
  eenheid_ids: string[];
}

export interface OrganisatieEenheidPersonenGroup {
  eenheid: OrganisatieEenheid;
  personen: Person[];
  children: OrganisatieEenheidPersonenGroup[];
}

const ORGANISATIE_TYPE_LABELS: Record<string, string> = {
  ministerie: 'Ministerie',
  directoraat_generaal: 'Directoraat-Generaal',
  directie: 'Directie',
  dienst: 'Dienst',
  bureau: 'Bureau',
  afdeling: 'Afdeling',
  cluster: 'Cluster',
  team: 'Team',
  zbo: 'ZBO / agentschap',
  gemeente: 'Gemeente',
  provincie: 'Provincie',
  waterschap: 'Waterschap',
  samenwerkingsorganisatie: 'Samenwerkingsorganisatie',
  caribisch_openbaar_lichaam: 'Caribisch openbaar lichaam',
  hoge_college_van_staat: 'Hoge College van Staat',
  rechtspraak: 'Rechtspraak',
  openbaar_ministerie: 'Openbaar Ministerie',
  synthetische_groep: 'Categorie',
  overig: 'Overig',
  uitvoeringsorganisatie: 'Uitvoeringsorganisatie',
  koepelorganisatie: 'Koepelorganisatie',
  stichting: 'Stichting',
  marktpartij: 'Marktpartij',
  onderwijsinstelling: 'Onderwijsinstelling',
  universiteit: 'Universiteit',
  hogeschool: 'Hogeschool',
};

/**
 * The color an entity type is known by: its badge, its modal accent, its graph
 * node. Each value is a Rijkshuisstijl primitive name, so it names a design
 * system color scale as is (see entityColorVar). Badge translates the ones that
 * carry meaning to a semantic tag role (see common/Badge.tsx).
 */
export type EntityColor = 'lintblauw' | 'groen' | 'paars' | 'geel' | 'hemelblauw' | 'roze' | 'donkerblauw' | 'coolgray' | 'rood' | 'oranje' | 'mosgroen' | 'violet';

/** The steps of the Rijkshuisstijl scale this app paints entity colors at. */
export type EntityColorStep = 50 | 400 | 500;

/**
 * An entity color as a CSS value. The primitive is `light-dark()` underneath,
 * so the tint follows the color scheme without a second table.
 */
export function entityColorVar(color: EntityColor, step: EntityColorStep = 500): string {
  // The design system dropped its coolgray scale; neutral holds the same grays.
  const scale = color === 'coolgray' ? 'neutral' : color;
  return `var(--primitives-color-${scale}-${step})`;
}

export const ORGANISATIE_TYPE_BADGE_COLORS: Record<string, EntityColor> = {
  ministerie: 'lintblauw',
  directoraat_generaal: 'paars',
  directie: 'geel',
  dienst: 'coolgray',
  bureau: 'coolgray',
  cluster: 'coolgray',
  afdeling: 'hemelblauw',
  team: 'groen',
  zbo: 'violet',
  gemeente: 'mosgroen',
  provincie: 'roze',
  waterschap: 'hemelblauw',
  samenwerkingsorganisatie: 'donkerblauw',
  caribisch_openbaar_lichaam: 'oranje',
  hoge_college_van_staat: 'rood',
  rechtspraak: 'rood',
  openbaar_ministerie: 'rood',
  synthetische_groep: 'donkerblauw',
  overig: 'coolgray',
  uitvoeringsorganisatie: 'violet',
  koepelorganisatie: 'donkerblauw',
  stichting: 'coolgray',
  marktpartij: 'oranje',
  onderwijsinstelling: 'paars',
  universiteit: 'paars',
  hogeschool: 'paars',
};

export function formatOrganisatieType(type: string): string {
  return ORGANISATIE_TYPE_LABELS[type] ?? type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

// Types die een gebruiker handmatig kan aanmaken via OrganisatieForm.
// TOOI-types (gemeente, provincie, zbo, ...) en synthetische groepen
// zitten hier expres niet bij — die komen alleen uit syncs en zouden
// anders botsen met TOOI-rijen via reconciliation.
const HANDMATIG_AANMAAKBARE_TYPES = [
  'ministerie',
  'directoraat_generaal',
  'directie',
  'dienst',
  'bureau',
  'afdeling',
  'cluster',
  'team',
  'stichting',
  'marktpartij',
  'koepelorganisatie',
  'overig',
] as const;

export const ORGANISATIE_TYPE_OPTIONS: { value: string; label: string }[] =
  HANDMATIG_AANMAAKBARE_TYPES.map((value) => ({
    value,
    label: ORGANISATIE_TYPE_LABELS[value] ?? value,
  }));

export const FUNCTIE_LABELS: Record<string, string> = {
  minister: 'Minister',
  staatssecretaris: 'Staatssecretaris',
  secretaris_generaal: 'Secretaris-Generaal',
  plaatsvervangend_secretaris_generaal: 'Plaatsvervangend Secretaris-Generaal',
  directeur_generaal: 'Directeur-Generaal',
  plaatsvervangend_directeur_generaal: 'Plaatsvervangend Directeur-Generaal',
  directeur: 'Directeur',
  afdelingshoofd: 'Afdelingshoofd',
  coordinator: 'Coördinator',
  beleidsmedewerker: 'Beleidsmedewerker',
  senior_beleidsmedewerker: 'Senior Beleidsmedewerker',
  adviseur: 'Adviseur',
  projectleider: 'Projectleider',
  programmamanager: 'Programmamanager',
  jurist: 'Jurist',
  'coördinerend_beleidsmedewerker': 'Coördinerend Beleidsmedewerker',
  communicatieadviseur: 'Communicatieadviseur',
  staff_engineer: 'Staff Engineer',
};

/**
 * Unicode-safe title case: capitalize the first letter of each space-separated word.
 * Unlike \b\w which treats non-ASCII (ö, é, …) as word boundaries, this splits
 * on whitespace so "coördinerend beleidsmedewerker" → "Coördinerend Beleidsmedewerker".
 */
export function titleCase(str: string): string {
  return str
    .split(' ')
    .map(w => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

export function formatFunctie(functie?: string | null): string | undefined {
  if (!functie) return undefined;
  return FUNCTIE_LABELS[functie] ?? titleCase(functie.replace(/_/g, ' '));
}

/** What someone does: their own function, otherwise the one a public source gives in this eenheid. */
export function functieVan(person: Pick<Person, 'functie' | 'functietitel'>): string | undefined {
  const titel = person.functietitel;
  return formatFunctie(person.functie) ?? (titel ? titel.charAt(0).toUpperCase() + titel.slice(1) : undefined);
}

// People
export interface PersonEmail {
  id: string;
  email: string;
  is_default: boolean;
  created_at: string;
}

export interface PersonPhone {
  id: string;
  phone_number: string;
  label: string;
  is_default: boolean;
  created_at: string;
}

export const PHONE_LABELS: Record<string, string> = {
  werk: 'Werk',
  mobiel: 'Mobiel',
  prive: 'Priv\u00e9',
};

/** Who pays someone: one answer of the API for every list, card and plate. */
export interface Werkgever {
  id: string;
  naam: string;
  /** The afkorting, or the name of an organisation without one. */
  kort: string;
  /** Code of its fixed color (`utils/werkgever.ts`), for the employers that have one. */
  kleur?: string | null;
}

/** Where someone works now, in the list of everyone. */
export interface Plaatsing {
  person_id: string;
  eenheid_id: string;
  eenheid_naam: string;
  /** What it is a part of, in short: "NLDD". Shown through `eenheidNaam`. */
  onderdeel_van?: string | null;
  dienstverband: string;
  in_dienst_bij: Werkgever | null;
  functietitel: string | null;
}

export interface Person {
  id: string;
  naam: string;
  email?: string;
  functie?: string;
  /** Only in the list of an eenheid: what a public source says they do there. */
  functietitel?: string | null;
  /** Only in the list of an eenheid: how they work there, and for whom. */
  dienstverband?: string | null;
  in_dienst_bij?: Werkgever | null;
  expertise?: string | null;
  description?: string;
  is_agent: boolean;
  is_admin: boolean;
  has_api_key?: boolean;
  is_active: boolean;
  created_at: string;
  last_seen_at?: string | null;
  emails: PersonEmail[];
  phones: PersonPhone[];
  default_email?: string | null;
  default_phone?: string | null;
  tk_persoon_id?: string | null;
  wikidata_qid?: string | null;
  bron?: 'handmatig' | 'tk_odata' | 'kabinet_yaml' | 'roo_leidinggevende' | 'abd_scrape';
  /** What the viewer may do, only for one person (`GET /people/{id}`). */
  can_edit?: boolean | null;
  can_place?: boolean | null;
}

/** Extended response from POST /api/people — includes one-time api_key for agents. */
export interface PersonCreateResult extends Person {
  api_key?: string | null;
}

export interface PersonCreate {
  naam: string;
  email?: string;
  functie?: string;
  expertise?: string;
  description?: string;
  is_agent?: boolean;
}

/** An emptied field is null: a key left out means "unchanged". */
export interface PersonUpdate {
  naam?: string;
  functie?: string | null;
  expertise?: string | null;
  description?: string | null;
  is_agent?: boolean;
}

export interface ApiKeyResponse {
  api_key: string;
  person_id: string;
}

/** A placement as the API takes it, besides who and where. */
export interface PlaatsingData {
  dienstverband: string;
  werkgever_eenheid_id: string | null;
  start_datum: string;
  eind_datum: string | null;
}

// PersonEditForm submit discriminated union
/** Create a new person (optionally link to org) */
interface PersonFormCreate {
  kind: 'create';
  data: PersonCreate;
  orgEenheidId?: string;
  /** How and since when they work there. */
  plaatsing?: PlaatsingData;
}

/** Link an existing person to an org */
interface PersonFormLink {
  kind: 'link';
  existingPersonId: string;
  orgEenheidId?: string;
  /** How and since when they work there. */
  plaatsing?: PlaatsingData;
}

/** Edit an existing person's fields */
interface PersonFormEdit {
  kind: 'edit';
  personId: string;
  data: PersonUpdate;
}

export type PersonFormSubmitParams = PersonFormCreate | PersonFormLink | PersonFormEdit;

// Person ↔ OrganisatieEenheid placements
export interface PersonOrganisatie {
  id: string;
  person_id: string;
  organisatie_eenheid_id: string;
  organisatie_eenheid_naam: string;
  /** What it is a part of, in short: "NLDD". Shown through `eenheidNaam`. */
  onderdeel_van?: string | null;
  dienstverband: string;
  /** What was filled in, when it does not follow from the eenheid. Gives no rights. */
  werkgever_eenheid_id?: string | null;
  werkgever_naam?: string | null;
  /** Who employs them, filled in or from the eenheid. Empty when nobody knows. */
  in_dienst_bij?: Werkgever | null;
  functietitel?: string | null;
  bron?: string;
  start_datum: string;
  eind_datum?: string | null;
  /** What the viewer may do with it. */
  can_change?: boolean | null;
  can_end?: boolean | null;
}

/** Someone employed by an eenheid who works in another one. */
export interface PersonElders {
  person_id: string;
  person_naam: string;
  functie: string | null;
  organisatie_eenheid_id: string;
  organisatie_eenheid_naam: string;
  /** What it is a part of, in short: "NLDD". Shown through `eenheidNaam`. */
  onderdeel_van?: string | null;
  dienstverband: string;
  start_datum: string;
  eind_datum: string | null;
}

export const DIENSTVERBAND_LABELS: Record<string, string> = {
  in_dienst: 'In dienst',
  op_opdracht: 'Op opdracht',
  gedetacheerd: 'Gedetacheerd',
  ingehuurd: 'Ingehuurd',
  extern: 'Extern',
};

// Person Summary (expanded card)
export interface PersonTaskSummary {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_date?: string;
}

export interface PersonStakeholderNode {
  node_id: string;
  node_title: string;
  node_type: NodeType;
  stakeholder_rol: string;
}

export interface PersonSummaryResponse {
  open_task_count: number;
  done_task_count: number;
  open_tasks: PersonTaskSummary[];
  stakeholder_nodes: PersonStakeholderNode[];
}

export interface NodeStakeholder {
  id: string;
  person: Person;
  rol: string;
}

export const STAKEHOLDER_ROL_LABELS: Record<string, string> = {
  eigenaar: 'Eigenaar',
  betrokken: 'Betrokken',
  adviseur: 'Adviseur',
  indiener: 'Indiener',
};

export const LEAD_CONTACT_ROL_LABELS: Record<string, string> = {
  contactpersoon: 'Externe contactpersoon',
  opdrachtgever: 'Opdrachtgever',
  betrokken: 'Betrokken',
  // Wie aan de lead werkt. Kan later in het casusteam, als lid van het
  // initiatief. Trekker is er niet: die hoort bij de casus.
  teamlid: 'Teamlid',
};

/** Persoon die een initiatief kan zien (direct lid of via een eenheid). */
export interface InitiatiefPersoon {
  id: string;
  naam: string;
  functie?: string | null;
  expertise?: string | null;
  is_agent: boolean;
  /** Directe rol op het initiatief, als die er is. */
  rol?: string | null;
  /** Gekoppelde eenheden waar deze persoon in zit. */
  via_eenheden?: string[];
}

export const CASUSTEAM_ROL_LABELS: Record<string, string> = {
  trekker: 'Trekker',
  teamlid: 'Teamlid',
};

export const INITIATIEF_ROL_LABELS: Record<string, string> = {
  eigenaar: 'Eigenaar',
  contributor: 'Bijdrager',
  viewer: 'Lezer',
};

// Notification type labels and colors
export const NOTIFICATION_TYPE_LABELS: Record<string, string> = {
  task_assigned: 'taak toegewezen',
  task_overdue: 'taak te laat',
  task_completed: 'taak afgerond',
  task_reassigned: 'taak overgedragen',
  node_updated: 'onderwerp bijgewerkt',
  edge_created: 'verbinding aangemaakt',
  coverage_needed: 'vervanging nodig',
  stakeholder_added: 'betrokkene toegevoegd',
  stakeholder_role_changed: 'rol gewijzigd',
  direct_message: 'bericht',
  agent_prompt: 'opdracht aan een agent',
  mention: 'vermelding',
  politieke_input_imported: 'kamerstuk',
  access_request: 'toegangsverzoek',
  placement_request: 'teamverzoek',
  placement_approved: 'toegevoegd aan team',
  placement_denied: 'verzoek afgewezen',
  people_left: 'vertrokken mensen',
  leidinggevende_klopt_niet: 'leidinggevende klopt niet',
  organisatie_voorstellen: 'voorstellen voor de organisatie',
  emoji_reaction: 'reactie',
};

// Activity
export interface Activity {
  id: string;
  event_type: string;
  actor_id?: string;
  actor_naam?: string;
  node_id?: string;
  task_id?: string;
  edge_id?: string;
  details?: Record<string, unknown>;
  created_at: string;
}

export interface ActivityFeedResponse {
  items: Activity[];
  total: number;
}

export const EVENT_TYPE_LABELS: Record<string, string> = {
  'node.created': 'Onderwerp aangemaakt',
  'node.updated': 'Onderwerp bewerkt',
  'node.deleted': 'Onderwerp verwijderd',
  'stakeholder.added': 'Betrokkene toegevoegd',
  'stakeholder.updated': 'Betrokkene rol gewijzigd',
  'stakeholder.removed': 'Betrokkene verwijderd',
  'node_tag.added': 'Tag toegevoegd aan onderwerp',
  'node_tag.removed': 'Tag verwijderd van onderwerp',
  'tag.created': 'Tag aangemaakt',
  'tag.updated': 'Tag bewerkt',
  'tag.deleted': 'Tag verwijderd',
  'task.created': 'Taak aangemaakt',
  'task.updated': 'Taak bewerkt',
  'task.deleted': 'Taak verwijderd',
  'edge.created': 'Verbinding aangemaakt',
  'edge.updated': 'Verbinding bewerkt',
  'edge.deleted': 'Verbinding verwijderd',
  'person.created': 'Persoon aangemaakt',
  'person.updated': 'Persoon bewerkt',
  'person.deleted': 'Persoon verwijderd',
  'person.organisatie_added': 'Toegevoegd aan eenheid',
  'person.organisatie_updated': 'Plaatsing bewerkt',
  'person.organisatie_removed': 'Verwijderd uit eenheid',
  'person.email_added': 'E-mailadres toegevoegd',
  'person.email_removed': 'E-mailadres verwijderd',
  'organisatie.created': 'Organisatie aangemaakt',
  'organisatie.updated': 'Organisatie bewerkt',
  'organisatie.deleted': 'Organisatie verwijderd',
  'parlementair.review_tasks_closed': 'Taken bij Kamerstukken zonder naam gesloten',
  'parlementair.picked_up': 'Kamerstuk opgepakt',
  'parlementair.rejected': 'Kamerstuk afgewezen',
  'parlementair.reviewed': 'Kamerstuk beoordeeld',
  'parlementair.edge_approved': 'Voorgestelde verbinding goedgekeurd',
  'parlementair.edge_rejected': 'Voorgestelde verbinding afgewezen',
  'parlementair.edge_reset': 'Beoordeling van verbinding teruggedraaid',
  'parlementair.import_triggered': 'Kamerstukken opgehaald',
  'lead.created': 'Lead aangemaakt',
  'lead.updated': 'Lead bewerkt',
  'lead.deleted': 'Lead verwijderd',
  'lead.moved': 'Lead verplaatst',
  'lead.merged': 'Leads samengevoegd',
  'lead_contact.added': 'Externe contactpersoon toegevoegd aan lead',
  'lead_contact.removed': 'Externe contactpersoon verwijderd van lead',
  'initiatief_node.added': 'Initiatief werkt aan onderwerp',
  'initiatief_node.removed': 'Initiatief werkt niet meer aan onderwerp',
  'lead_node.added': 'Onderwerp gekoppeld aan lead',
  'lead_node.removed': 'Onderwerp ontkoppeld van lead',
  'lead_tag.added': 'Tag toegevoegd aan lead',
  'lead_tag.removed': 'Tag verwijderd van lead',
  'lead_activity.added': 'Notitie toegevoegd aan lead',
  'lead_attachment.uploaded': 'Bijlage geüpload bij lead',
  'lead_attachment.deleted': 'Bijlage verwijderd bij lead',
  'initiatief.created': 'Initiatief aangemaakt',
  'initiatief.updated': 'Initiatief bewerkt',
  'initiatief.deleted': 'Initiatief verwijderd',
  'initiatief_member.added': 'Lid toegevoegd aan initiatief',
  'initiatief_member.removed': 'Lid verwijderd van initiatief',
  'initiatief_member.updated': 'Lidrol gewijzigd in initiatief',
  'initiatief_eenheid.added': 'Eenheid toegevoegd aan initiatief',
  'initiatief_eenheid.removed': 'Eenheid verwijderd van initiatief',
  'externe_organisatie.created': 'Externe organisatie aangemaakt',
  'externe_organisatie.updated': 'Externe organisatie bewerkt',
  'externe_organisatie.deleted': 'Externe organisatie verwijderd',
  'bijlage.uploaded': 'Bijlage geüpload',
  'bijlage.deleted': 'Bijlage verwijderd',
  'import.politieke_inputs': 'Politieke inputs geïmporteerd',
  'import.nodes': 'Onderwerpen geïmporteerd',
  'import.edges': 'Verbindingen geïmporteerd',
  'opdracht.created': 'Opdracht aangemaakt',
  'opdracht.updated': 'Opdracht bewerkt',
  'opdracht.deleted': 'Opdracht verwijderd',
  'opdracht.begrotingsjaar_bevestigd': 'Begrotingsjaar van FCC bevestigd',
  'person.merged': 'Personen samengevoegd',
  'person.login_linked': 'Profiel aan nieuwe login gekoppeld',
  'organisatie_voorstel.ingediend': 'Voorstellen voor de organisatie ingediend',
  'organisatie_voorstel.goedgekeurd': 'Voorstel voor de organisatie goedgekeurd',
  'organisatie_voorstel.afgewezen': 'Voorstel voor de organisatie afgewezen',
  'organisatie_voorstel.doorgegeven': 'Voorstel voor de organisatie doorgegeven',
  'organisatie_voorstel.teruggehaald': 'Doorgegeven voorstel teruggehaald',
  'organisatie_voorstel.ingetrokken': 'Voorstel voor de organisatie ingetrokken',
  'person.departure_confirmed': 'Vertrek van persoon bevestigd',
  'person.departure_dismissed': 'Signaal over vertrek afgewezen',
  'person.api_key_rotated': 'API-sleutel vernieuwd',
  'personal_api_key.created': 'Persoonlijke API-sleutel gemaakt',
  'personal_api_key.revoked': 'Persoonlijke API-sleutel ingetrokken',
  'person.foto_geplaatst': 'Foto geplaatst',
  'person.foto_toestemming': 'Toestemming voor foto gegeven',
  'person.foto_verwijderd': 'Foto verwijderd',
  'person.foto_verwijderd_door_beheer': 'Foto verwijderd door beheer',
  'person.privacykeuze': 'Keuze voor naam op de orgplaat gewijzigd',
  'whitelist.added': 'Adres op de toegangslijst gezet',
  'whitelist.removed': 'Adres van de toegangslijst gehaald',
  'access_request.approved': 'Toegangsverzoek goedgekeurd',
  'access_request.denied': 'Toegangsverzoek afgewezen',
  'organisatie.merged': 'Organisatie-eenheden samengevoegd',
  'organisatie.merge_dismissed': 'Voorstel tot samenvoegen afgewezen',
  'role.assigned': 'Rol toegekend',
  'role.revoked': 'Rol ingetrokken',
  'resource_permission.added': 'Toegang toegekend',
  'resource_permission.removed': 'Toegang ingetrokken',
  'sharing.created': 'Deling aangemaakt',
  'sharing.revoked': 'Deling ingetrokken',
  'eenheid_module.updated': 'Modules van eenheid gewijzigd',
  'samenwerkingsverband.created': 'Samenwerkingsverband aangemaakt',
  'samenwerkingsverband.updated': 'Samenwerkingsverband bewerkt',
  'samenwerkingsverband.deleted': 'Samenwerkingsverband verwijderd',
  'samenwerkingsverband.lid_added': 'Lid toegevoegd aan samenwerkingsverband',
  'samenwerkingsverband.lid_updated': 'Lid van samenwerkingsverband bewerkt',
  'samenwerkingsverband.lid_removed': 'Lid verwijderd uit samenwerkingsverband',
  'kring.aangemaakt': 'Smoelenboek aangezet',
  'kring.eenheid_toegevoegd': 'Eenheid toegevoegd aan smoelenboek',
  'kring.eenheid_verwijderd': 'Eenheid uit smoelenboek gehaald',
  'kring.verwijderd': 'Smoelenboek uitgezet',
  'orgplaat.nieuw': 'Orgplaat aangemaakt',
  'orgplaat.aangemaakt': 'Orgplaat aangemaakt',
  'orgplaat.bijgewerkt': 'Orgplaat bewerkt',
  'orgplaat.gecorrigeerd': 'Bevroren orgplaat gecorrigeerd',
  'orgplaat.geimporteerd': 'Orgplaten geïmporteerd',
  'orgplaat.gekoppeld': 'Namen gekoppeld op de orgplaten',
  'orgplaat.vakken_gekoppeld': 'Vakken van de orgplaat aan de organisatie gekoppeld',
  'orgplaat.toegang_gewijzigd': 'Gewijzigd wie de orgplaten ziet',
  'orgplaat.overgenomen': 'Wijzigingen van de orgplaat overgenomen in de organisatie',
  'orgplaat.verwijderd': 'Orgplaat verwijderd',
  'mattermost.lidmaatschap_ingesteld': 'Mattermost-lidmaatschap ingesteld',
  'mattermost.lidmaatschap_verwijderd': 'Mattermost-lidmaatschap verwijderd',
  'mattermost.onboarding_sync': 'Mensen toegevoegd in Mattermost',
  'opdracht_member.added': 'Persoon toegevoegd aan opdracht',
  'opdracht_member.updated': 'Persoon bij opdracht gewijzigd',
  'opdracht_member.removed': 'Persoon verwijderd van opdracht',
  'opdracht_eenheid.added': 'Eenheid toegevoegd aan opdracht',
  'opdracht_eenheid.updated': 'Eenheid bij opdracht gewijzigd',
  'opdracht_eenheid.removed': 'Eenheid verwijderd van opdracht',
  'opdracht.contacts_matched': 'Contacten van opdracht gekoppeld',
  'opdracht.bulk_contacts_matched': 'Contacten van opdrachten gekoppeld',
  'admin.config_update': 'Omgevingsvariabele gewijzigd',
  'seed.database_export': 'Database geëxporteerd',
  'seed.database_import': 'Database geïmporteerd',
  'seed.database_reset': 'Database leeggemaakt',
  'casus.started': 'Casus gestart',
  'casus.updated': 'Casus bewerkt',
  'casus.deleted': 'Casus verwijderd',
  'casus.afgewezen': 'Casus afgewezen',
  'casus.afwijzing_bijgewerkt': 'Afwijzing van casus bewerkt',
  'casus.heropend': 'Casus heropend',
  'casus.koelkast_in': 'Casus in de koelkast gezet',
  'casus.koelkast_uit': 'Casus uit de koelkast gehaald',
  'casus.koelkast_bijgewerkt': 'Koelkast van casus bewerkt',
  'casus.soorten_gezet': 'Soorten van casus gewijzigd',
  'casus.public_text_updated': 'Publieke tekst van casus bewerkt',
  'casus.published': 'Casus vrijgegeven',
  'casus.unpublished': 'Vrijgave van casus ingetrokken',
  'casus.kanaal_gekoppeld': 'Kanaal gekoppeld aan casus',
  'casus.kanaal_ontkoppeld': 'Kanaal ontkoppeld van casus',
  'casus.kanaal_voortgang': 'Voortgang in kanaal van casus gewijzigd',
  'casus.kanaal_weer_aan': 'Kanaal van casus weer aangezet',
  'casus.kanaalbericht_opnieuw': 'Voortgangsbericht van casus opnieuw verstuurd',
  'casus_team.added': 'Teamlid toegevoegd aan casus',
  'casus_team.removed': 'Teamlid verwijderd van casus',
  'casussoort.created': 'Casussoort aangemaakt',
  'casussoort.updated': 'Casussoort bewerkt',
  'casussoort.deleted': 'Casussoort verwijderd',
  'issue.created': 'Onderzoeksvraag aangemaakt',
  'issue.updated': 'Onderzoeksvraag bewerkt',
  'issue.deleted': 'Onderzoeksvraag verwijderd',
  'issue.public_text_updated': 'Publieke tekst van onderzoeksvraag bewerkt',
  'issue.published': 'Onderzoeksvraag vrijgegeven',
  'issue.unpublished': 'Vrijgave van onderzoeksvraag ingetrokken',
  'onderzoeksverslag.uploaded': 'Onderzoeksverslag geüpload',
  'onderzoeksverslag.replaced': 'Onderzoeksverslag vervangen',
  'onderzoeksverslag.deleted': 'Onderzoeksverslag verwijderd',
  'onderzoeksverslag.openbaar': 'Akkoord gegeven op openbaar maken van verslag',
  'onderzoeksverslag.niet_openbaar': 'Akkoord op openbaar maken van verslag ingetrokken',
  'initiatief.settings_updated': 'Instellingen van initiatief gewijzigd',
  'initiatief_eenheid.updated': 'Rol van eenheid in initiatief gewijzigd',
  'initiatief_cirkel.updated': 'Cirkel van initiatief bewerkt',
  'initiatief_persoon.focus_gezet': 'Focus van persoon gewijzigd',
  'initiatief_rol.created': 'Rol in initiatief aangemaakt',
  'initiatief_rol.updated': 'Rol in initiatief bewerkt',
  'initiatief_rol.deleted': 'Rol in initiatief verwijderd',
  'initiatief_rol.geimporteerd': 'Rollen in initiatief geïmporteerd',
  'initiatief_rol.interesse_gezet': 'Interesse in rol vastgelegd',
  'initiatief_rol.interesse_verwijderd': 'Interesse in rol verwijderd',
  'initiatief_rol.raakvlak_gemaakt': 'Raakvlak tussen rollen vastgelegd',
  'initiatief_rol.raakvlak_verwijderd': 'Raakvlak tussen rollen verwijderd',
  'lead_activity.deleted': 'Notitie verwijderd bij lead',
  'lead_column.created': 'Kolom op leadbord aangemaakt',
  'lead_column.updated': 'Kolom op leadbord bewerkt',
  'lead_column.deleted': 'Kolom op leadbord verwijderd',
  'lead_column.reordered': 'Kolommen op leadbord verplaatst',
  'llm.antwoord_onleesbaar': 'Antwoord van het taalmodel was niet te lezen',
  'lead_github_link.added': 'GitHub-link toegevoegd aan lead',
  'lead_github_link.deleted': 'GitHub-link verwijderd van lead',
  'lead_update.created': 'Update toegevoegd aan lead',
  'task_attachment.uploaded': 'Bijlage geüpload bij taak',
  'task_attachment.deleted': 'Bijlage verwijderd bij taak',
  'task_comment.added': 'Opmerking geplaatst bij taak',
  'task_comment.deleted': 'Opmerking verwijderd bij taak',
  'debat.aangekondigd': 'Debat aangekondigd',
  'debat.aankondiging_verwijderd': 'Aankondiging van debat verwijderd',
  'parlementair.reopened': 'Kamerstuk heropend',
  'parlementair.reprocess_triggered': 'Kamerstukken opnieuw verwerkt',
  'parlementair.abonnement_toegevoegd': 'Zoekterm toegevoegd',
  'parlementair.abonnement_verwijderd': 'Zoekterm verwijderd',
  'parlementair.signaalcontext_gewijzigd': 'Uitleg voor de beoordeling gewijzigd',
};

export const EVENT_TYPE_CATEGORY_LABELS: Record<string, string> = {
  node: 'Onderwerpen',
  task: 'Taken',
  edge: 'Verbindingen',
  person: 'Personen',
  organisatie: 'Organisatie',
  tag: 'Tags',
  node_tag: 'Tags van onderwerpen',
  stakeholder: 'Betrokkenen',
  parlementair: 'Kamerstukken',
  lead: 'Leads',
  lead_contact: 'Lead-contacten',
  initiatief_node: 'Onderwerpen van initiatieven',
  lead_node: 'Onderwerpen van leads',
  lead_tag: 'Lead-tags',
  lead_activity: 'Lead-activiteiten',
  lead_attachment: 'Lead-bijlagen',
  initiatief: 'Initiatieven',
  initiatief_member: 'Initiatief-leden',
  initiatief_eenheid: 'Initiatief-eenheden',
  externe_organisatie: 'Externe organisaties',
  bijlage: 'Bijlagen',
  import: 'Imports',
  opdracht: 'Opdrachten',
  opdracht_member: 'Opdracht-personen',
  opdracht_eenheid: 'Opdracht-eenheden',
  role: 'Rollen',
  resource_permission: 'Toegang',
  sharing: 'Delingen',
  samenwerkingsverband: 'Samenwerkingsverbanden',
  kring: 'Smoelenboek',
  orgplaat: 'Orgplaat',
  mattermost: 'Mattermost',
  eenheid_module: 'Modules van eenheden',
  admin: 'Configuratie',
  seed: 'Database',
  casus: 'Casussen',
  issue: 'Onderzoeksvragen',
  onderzoeksverslag: 'Onderzoeksverslagen',
  debat: 'Debatten',
};

// Inbox
export interface InboxItem {
  id: string;
  type: string;
  /** Original notification type (e.g. "stakeholder_added") for display label */
  notification_type?: string;
  title: string;
  description?: string;
  source?: string;
  node_id?: string;
  task_id?: string;
  lead_id?: string;
  sender_name?: string;
  reply_count?: number;
  created_at: string;
  read: boolean;
  /** How it stands now, before the text: "Al afgehandeld". */
  note?: string;
  /** The action of the list is not for this one. */
  fixed?: boolean;
}

export interface InboxResponse {
  items: InboxItem[];
  total: number;
  unread_count: number;
}

// Search
export type SearchResultType =
  | 'corpus_node'
  | 'task'
  | 'person'
  | 'organisatie_eenheid'
  | 'parlementair_item'
  | 'tag'
  | 'lead'
  | 'initiatief'
  | 'casus'
  | 'issue'
  | 'initiatief_update'
  | 'opdracht'
  | 'samenwerkingsverband';

/** What each type asks; null where membership of the initiatief decides, so anyone may look. */
export const SEARCH_TYPE_PERMISSIONS: Record<SearchResultType, string | null> = {
  corpus_node: 'node:read',
  task: 'task:read',
  person: 'people:read',
  organisatie_eenheid: 'org:read',
  parlementair_item: 'node:read',
  tag: 'node:read',
  lead: 'lead:read',
  initiatief: null,
  casus: null,
  issue: null,
  initiatief_update: null,
  opdracht: 'opdracht:read',
  samenwerkingsverband: 'samenwerkingsverband:read',
};

export const SEARCH_RESULT_TYPE_LABELS: Record<SearchResultType, string> = {
  corpus_node: 'Beleid',
  task: 'Taak',
  person: 'Persoon',
  organisatie_eenheid: 'Organisatie',
  parlementair_item: 'Kamerstuk',
  tag: 'Tag',
  lead: 'Lead',
  initiatief: 'Initiatief',
  casus: 'Casus',
  issue: 'Onderzoeksvraag',
  initiatief_update: 'Update',
  opdracht: 'Opdracht',
  samenwerkingsverband: 'Samenwerkingsverband',
};

export interface SearchResult {
  id: string;
  result_type: SearchResultType;
  title: string;
  subtitle?: string;
  /** Only for an eenheid: what it is a part of, in short. */
  onderdeel_van?: string | null;
  description?: string;
  score: number;
  highlights?: string[];
  url: string;
}

export interface SearchResponse {
  results: SearchResult[];
  /** Everything found, also what the limit left out of `results`. */
  total: number;
  /** The same per type, for the types in `results`. */
  counts: Partial<Record<SearchResultType, number>>;
  query: string;
}

// Graph View
export interface GraphViewResponse {
  nodes: CorpusNode[];
  edges: Edge[];
}

// Tags
export interface Tag {
  id: string;
  name: string;
  parent_id?: string | null;
  description?: string | null;
  created_at: string;
  children?: Tag[];
}

export interface NodeTagResponse {
  id: string;
  tag: Tag;
  created_at: string;
}

// Parlementair Item
export type ParlementairItemType = 'motie' | 'kamervraag' | 'toezegging' | 'amendement' | 'commissiedebat' | 'schriftelijk_overleg' | 'interpellatie' | 'tkconv_document' | 'nieuwsartikel' | 'bekendmaking';
export type ParlementairItemStatus = 'pending' | 'imported' | 'reviewed' | 'rejected' | 'out_of_scope';
export type ParlementairStand = ParlementairItemStatus | 'nieuw' | 'opgepakt' | 'niet_opgepakt';
export type SuggestedEdgeStatus = 'pending' | 'approved' | 'rejected';

export const PARLEMENTAIR_TYPE_LABELS: Record<string, string> = {
  motie: 'Motie',
  kamervraag: 'Kamervraag',
  toezegging: 'Toezegging',
  amendement: 'Amendement',
  commissiedebat: 'Commissiedebat',
  schriftelijk_overleg: 'Schriftelijk Overleg',
  interpellatie: 'Interpellatie',
  tkconv_document: 'Kamerstuk',
  nieuwsartikel: 'Nieuws',
  bekendmaking: 'Bekendmaking',
};

export const PARLEMENTAIR_TYPE_COLORS: Record<string, EntityColor> = {
  motie: 'roze',
  kamervraag: 'lintblauw',
  toezegging: 'geel',
  amendement: 'paars',
  commissiedebat: 'hemelblauw',
  schriftelijk_overleg: 'donkerblauw',
  interpellatie: 'rood',
  tkconv_document: 'violet',
  nieuwsartikel: 'oranje',
  bekendmaking: 'mosgroen',
};

export const ALL_PARLEMENTAIR_TYPES: ParlementairItemType[] = Object.keys(
  PARLEMENTAIR_TYPE_LABELS,
) as ParlementairItemType[];

export interface ParlementairItem {
  id: string;
  type: ParlementairItemType;
  zaak_id: string;
  zaak_nummer: string;
  titel: string;
  onderwerp: string;
  bron: string;
  datum?: string;
  status: ParlementairItemStatus;
  corpus_node_id?: string;
  indieners?: string[];
  document_tekst?: string;
  document_url?: string;
  llm_samenvatting?: string;
  matched_tags?: string[];
  deadline?: string;
  ministerie?: string;
  extra_data?: Record<string, unknown>;
  imported_at?: string;
  reviewed_at?: string;
  created_at: string;
  suggested_edges?: SuggestedEdge[];
  /** The status, with `imported` split up in what is new, picked up, and neither. */
  stand?: ParlementairStand;
  opgepakt_door?: { id: string; naam: string } | null;
}

export interface SuggestedEdge {
  id: string;
  parlementair_item_id: string;
  target_node_id: string;
  target_node?: CorpusNode;
  edge_type_id: string;
  confidence: number;
  reason?: string;
  status: SuggestedEdgeStatus;
  edge_id?: string;
  reviewed_at?: string;
  created_at: string;
}

export const PARLEMENTAIR_STAND_LABELS: Record<ParlementairStand, string> = {
  nieuw: 'Nieuw',
  opgepakt: 'Opgepakt',
  niet_opgepakt: 'Niet opgepakt',
  pending: 'In wachtrij',
  imported: 'Te beoordelen',
  reviewed: 'Beoordeeld',
  rejected: 'Afgewezen',
  out_of_scope: 'Niet voor ons',
};

export const PARLEMENTAIR_STAND_COLORS: Record<ParlementairStand, EntityColor> = {
  nieuw: 'lintblauw',
  opgepakt: 'violet',
  niet_opgepakt: 'coolgray',
  pending: 'geel',
  imported: 'lintblauw',
  reviewed: 'groen',
  rejected: 'coolgray',
  out_of_scope: 'coolgray',
};

// Access Requests
export type AccessRequestStatus = 'pending' | 'approved' | 'denied';

export interface AccessRequest {
  id: string;
  email: string;
  naam: string;
  status: AccessRequestStatus;
  requested_at: string;
  reviewed_at?: string | null;
  reviewed_by_id?: string | null;
  deny_reason?: string | null;
  oude_email?: string | null;
  gekoppeld_person_id?: string | null;
  /** Alleen gevuld voor een systeembeheerder, zolang het verzoek openstaat. */
  mogelijke_profielen?: PossibleProfile[];
  /** De login heeft al een profiel: alleen het adres is nieuw. */
  houdt_profiel?: boolean;
  alleen_systeembeheerder?: boolean;
}

export interface PossibleProfile {
  id: string;
  naam: string;
  functie?: string | null;
  email?: string | null;
  eenheden: string[];
  last_seen_at?: string | null;
}

// Node sub-detail types (parlementair item, bron, bijlage)
export interface NodeParlementairItem {
  type: string;
  indieners: string[];
  document_url: string | null;
  zaak_nummer: string;
  bron: string;
  datum: string | null;
  deadline: string | null;
  ministerie: string | null;
}

export interface NodeBronDetail {
  type: string;
  auteur: string | null;
  publicatie_datum: string | null;
  url: string | null;
}

export interface BijlageInfo {
  id: string;
  bestandsnaam: string;
  content_type: string;
  bestandsgrootte: number;
  bestand_beschikbaar: boolean;
  created_at: string;
}

// LLM suggestion types
export interface TagSuggestionRequest {
  title: string;
  description?: string | null;
  node_type?: string;
}

export interface TagSuggestionResponse {
  matched_tags: string[];
  suggested_new_tags: string[];
  available: boolean;
}

export interface EdgeSuggestionItem {
  target_node_id: string;
  target_node_title: string;
  target_node_type: string;
  confidence: number;
  suggested_edge_type: string;
  reason: string;
}

// Gap detection (B3)
export interface GapItem {
  step_number: number;
  step_question: string;
  missing_types: string[];
  present_types: string[];
  has_stakeholders: boolean;
}

export interface GapAnalysisResponse {
  gaps: GapItem[];
  completed_count: number;
  total_steps: number;
  narrative: string;
  recommendations: string[];
  available: boolean;
}

export interface CorpusGapSummaryItem {
  dossier_id: string;
  dossier_title: string;
  completed_count: number;
  total_steps: number;
  has_stakeholders: boolean;
}

// Kompas guidance (A5)
export interface KompasGuidanceResponse {
  suggestions: EdgeSuggestionItem[];
  available: boolean;
}

// Similar nodes (A3)
export interface SimilarNodeItem {
  id: string;
  title: string;
  node_type: string;
  similarity: number;
}

export interface SimilarNodesResponse {
  items: SimilarNodeItem[];
}

// Mention types
export interface MentionReference {
  source_type: string;
  source_id: string;
  source_title: string;
}

// Edge Schema Rules
export interface EdgeSchemaRule {
  id: string;
  from_node_type: string;
  to_node_type: string;
  edge_type_id: string;
}

export interface EdgeSchemaRuleCreate {
  from_node_type: string;
  to_node_type: string;
  edge_type_id: string;
}

export interface ValidEdgeTypesResponse {
  edge_type_ids: string[];
  schema_active: boolean;
}

// Filter types
export interface EdgeFilters {
  from_node_id?: string;
  to_node_id?: string;
  edge_type_id?: string;
  node_id?: string;
}

export interface TaskFilters {
  status?: TaskStatus;
  priority?: TaskPriority;
  assignee_id?: string;
  node_id?: string;
  casus_id?: string;
  organisatie_eenheid_id?: string;
  opdracht_id?: string;
  include_children?: boolean;
}

export interface ActivityFeedParams {
  [key: string]: string | number | boolean | undefined;
  skip?: number;
  limit?: number;
  event_type?: string;
  actor_id?: string;
}

export interface ParlementairItemFilters {
  status?: string;
  bron?: string;
  types?: string[];
  search?: string;
}

// Parlementair review types
export interface ReprocessResult {
  total: number;
  matched: number;
  out_of_scope: number;
  skipped: number;
  error?: string;
}

export interface CompleteReviewData {
  eigenaar_id: string;
  tasks?: { title: string; description?: string; assignee_id?: string; deadline?: string }[];
}

// Notification types
export interface ReactionSummary {
  emoji: string;
  count: number;
  sender_names: string[];
  reacted_by_me: boolean;
}

export interface Notification {
  id: string;
  person_id: string;
  sender_id?: string;
  sender_name?: string;
  type: string;
  title: string;
  message?: string;
  is_read: boolean;
  related_node_id?: string;
  related_task_id?: string;
  related_lead_id?: string;
  parent_id?: string;
  thread_id?: string;
  reply_count: number;
  created_at: string;
  last_activity_at?: string;
  last_message?: string;
  reactions: ReactionSummary[];
}

export interface UnreadCountResponse {
  count: number;
}

export interface DashboardStats {
  corpus_node_count: number;
  open_task_count: number;
  overdue_task_count: number;
  active_opdracht_budget: number;
  /** The year that active_opdracht_budget is of. */
  begrotingsjaar?: number;
}

// Import/Export types
export interface DatabaseBackupInfo {
  exported_at: string;
  alembic_revision: string;
  format_version: number;
  encrypted: boolean;
  /** Empty when nobody made a backup here yet. */
  last_export_at?: string | null;
}

export interface DatabaseRestoreResult {
  success: boolean;
  tables_restored: number;
  alembic_revision_from: string;
  alembic_revision_to: string;
  migrations_applied: number;
  message: string;
}

export interface DatabaseResetResult {
  success: boolean;
  tables_cleared: number;
  admin_persons_created: number;
  message: string;
}

// WebAuthn types
export interface WebAuthnCredential {
  id: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
}

// Opdracht
export enum OpdrachtType {
  OPDRACHT = 'opdracht',
  SUBSIDIE = 'subsidie',
}

export const OPDRACHT_TYPE_LABELS: Record<OpdrachtType, string> = {
  [OpdrachtType.OPDRACHT]: 'Opdracht',
  [OpdrachtType.SUBSIDIE]: 'Subsidie',
};

export const OPDRACHT_TYPE_COLORS: Record<OpdrachtType, EntityColor> = {
  [OpdrachtType.OPDRACHT]: 'lintblauw',
  [OpdrachtType.SUBSIDIE]: 'groen',
};

export enum OpdrachtStatus {
  CONCEPT = 'concept',
  ACTIEF = 'actief',
  AFGEROND = 'afgerond',
  VERANTWOORD = 'verantwoord',
  GEANNULEERD = 'geannuleerd',
}

export const OPDRACHT_STATUS_LABELS: Record<OpdrachtStatus, string> = {
  [OpdrachtStatus.CONCEPT]: 'Concept',
  [OpdrachtStatus.ACTIEF]: 'Actief',
  [OpdrachtStatus.AFGEROND]: 'Afgerond',
  [OpdrachtStatus.VERANTWOORD]: 'Verantwoord',
  [OpdrachtStatus.GEANNULEERD]: 'Geannuleerd',
};

export const OPDRACHT_STATUS_COLORS: Record<OpdrachtStatus, EntityColor> = {
  [OpdrachtStatus.CONCEPT]: 'donkerblauw',
  [OpdrachtStatus.ACTIEF]: 'lintblauw',
  [OpdrachtStatus.AFGEROND]: 'groen',
  [OpdrachtStatus.VERANTWOORD]: 'mosgroen',
  [OpdrachtStatus.GEANNULEERD]: 'coolgray',
};

export enum Kostensoort {
  INVESTERING = 'investering',
  EXPLOITATIE = 'exploitatie',
  GEMENGD = 'gemengd',
}

export const KOSTENSOORT_LABELS: Record<Kostensoort, string> = {
  [Kostensoort.INVESTERING]: 'Investering',
  [Kostensoort.EXPLOITATIE]: 'Exploitatie',
  [Kostensoort.GEMENGD]: 'Gemengd',
};

export interface OpdrachtNodeResponse {
  id: string;
  opdracht_id: string;
  node_id: string;
  relatie_type: string;
  node_title?: string | null;
  node_type?: string | null;
}

export interface OpdrachtNodeCreate {
  node_id: string;
  relatie_type?: string;
}

export type SyncStatus = 'synced' | 'pending_push' | 'pending_pull' | 'conflict' | 'error';

export const SYNC_STATUS_LABELS: Record<SyncStatus, string> = {
  synced: 'Gelijk aan FCC',
  pending_push: 'Moet nog naar FCC',
  pending_pull: 'Moet nog uit FCC komen',
  conflict: 'Verschil met FCC',
  error: 'Fout',
};

export type FccTrafficLight = 'green' | 'orange' | 'red';

/**
 * A traffic light is semantic, so these are design-system color tokens rather
 * than class names. The dot paints from the value directly, so anything that is
 * not a real custom property renders as no color at all.
 */
export const FCC_TRAFFIC_LIGHT_FIELDS: { key: string; label: string }[] = [
  { key: 'Status_Planning_2', label: 'Planning' },
  { key: 'Status_Budget', label: 'Budget' },
  { key: 'Status_Risico_s', label: "Risico's" },
  { key: 'Status_Doelrealisatie', label: 'Doelrealisatie' },
];

export interface OpdrachtMember {
  opdracht_id: string;
  person_id: string;
  person_naam: string;
  rol: string;
  source: 'manual' | 'ai';
  ai_confidence: number | null;
  ai_reason: string | null;
  created_at: string;
}

export interface OpdrachtEenheid {
  opdracht_id: string;
  eenheid_id: string;
  eenheid_naam: string;
  rol: string;
  source: 'manual' | 'ai';
  ai_confidence: number | null;
  ai_reason: string | null;
  created_at: string;
}

/** Mirrors `OpdrachtNodeRelatieType` in the backend; any other value is refused. */
export const OPDRACHT_NODE_RELATIE_LABELS: Record<string, string> = {
  draagt_bij_aan: 'Draagt bij aan',
  bekostigt: 'Bekostigt',
};

export const OPDRACHT_CONTACT_ROL_LABELS: Record<string, string> = {
  betrokken: 'Betrokken',
  contactpersoon: 'Contactpersoon',
  eigenaar: 'Eigenaar',
};

export interface Opdracht {
  id: string;
  type: string;
  titel: string;
  beschrijving?: string | null;
  begrotingsjaar: number;
  budget?: number | null;
  gerealiseerd?: number | null;
  kostensoort?: string | null;
  volgend_jaar_benodigd?: number | null;
  volgend_jaar_aangevraagd?: number | null;
  instrument_id?: string | null;
  instrument?: { id: string; title: string; node_type: string } | null;
  opdrachtnemer_eenheid_id?: string | null;
  opdrachtnemer?: OrganisatieEenheidSummary | null;
  opdrachtgever_id?: string | null;
  opdrachtgever?: { id: string; naam: string } | null;
  verantwoordelijke_id?: string | null;
  verantwoordelijke?: { id: string; naam: string } | null;
  subsidieregeling?: string | null;
  beschikking_nummer?: string | null;
  status: string;
  referentie?: string | null;
  startdatum?: string | null;
  einddatum?: string | null;
  // FCC sync fields
  fcc_id?: string | null;
  sync_status?: SyncStatus | null;
  sync_direction?: string | null;
  last_synced_at?: string | null;
  fcc_funnelfase?: string | null;
  fcc_afdeling?: string | null;
  fcc_portfolio?: string | null;
  fcc_labels?: string | null;
  fcc_raw_data?: Record<string, unknown> | null;
  node_koppelingen?: OpdrachtNodeResponse[];
  members?: OpdrachtMember[];
  eenheden?: OpdrachtEenheid[];
  created_by_id?: string | null;
  created_at: string;
  updated_at?: string | null;
}

export interface FccSyncTriggerResponse {
  pulled: number;
  pushed: number;
}

export interface FccLastSync {
  last_synced_at: string | null;
  /** Since when FCC cannot be read, and why; empty when the last round went well. */
  failing_since: string | null;
  reden: string | null;
}

export interface FccBegrotingsjaar {
  fcc_jaar: number;
  huidig_jaar: number;
  /** A new year began and nobody confirmed yet that FCC moved along. */
  wacht: boolean;
  /** Whether FCC is configured, not whether it answers right now. */
  gekoppeld: boolean;
}

export type FccVerschilReden = 'conflict' | 'eigen_bedrag' | 'niet_overgenomen' | 'niet_in_fcc' | 'niet_hier' | 'onleesbaar';

export const FCC_VERSCHIL_LABELS: Record<FccVerschilReden, string> = {
  conflict: 'Hier en in FCC gewijzigd',
  eigen_bedrag: 'Hier aangepast',
  niet_overgenomen: 'In FCC gewijzigd, nog niet overgenomen',
  niet_in_fcc: 'Staat niet in FCC',
  niet_hier: 'Staat alleen in FCC',
  onleesbaar: 'Bedrag in FCC is niet te lezen',
};

interface FccBedragen {
  budget: string;
  gerealiseerd: string;
}

export interface FccVerschil {
  opdracht_id: string | null;
  fcc_id: string;
  titel: string;
  reden: FccVerschilReden;
  ons: FccBedragen;
  fcc: FccBedragen;
}

export interface FccAansluiting extends FccBegrotingsjaar {
  ons: FccBedragen;
  fcc: FccBedragen;
  projecten: number;
  lijkt_omgezet: boolean;
  verschillen: FccVerschil[];
}

export interface OpdrachtWijziging {
  created_at: string;
  door: string | null;
  bron: 'bouwmeester' | 'fcc';
  wijzigingen: Record<string, [string | null, string | null]>;
}

export interface OpdrachtCreate {
  type: OpdrachtType;
  titel: string;
  beschrijving?: string | null;
  begrotingsjaar: number;
  budget?: number | null;
  gerealiseerd?: number | null;
  kostensoort?: Kostensoort | null;
  volgend_jaar_benodigd?: number | null;
  volgend_jaar_aangevraagd?: number | null;
  instrument_id: string;
  opdrachtnemer_eenheid_id?: string | null;
  opdrachtgever_id?: string | null;
  verantwoordelijke_id?: string | null;
  subsidieregeling?: string | null;
  beschikking_nummer?: string | null;
  status?: OpdrachtStatus;
  referentie?: string | null;
  startdatum?: string | null;
  einddatum?: string | null;
  node_koppelingen?: OpdrachtNodeCreate[];
}

export interface OpdrachtUpdate {
  type?: OpdrachtType;
  titel?: string;
  beschrijving?: string | null;
  begrotingsjaar?: number;
  budget?: number | null;
  gerealiseerd?: number | null;
  kostensoort?: Kostensoort | null;
  volgend_jaar_benodigd?: number | null;
  volgend_jaar_aangevraagd?: number | null;
  instrument_id?: string;
  opdrachtnemer_eenheid_id?: string | null;
  opdrachtgever_id?: string | null;
  verantwoordelijke_id?: string | null;
  subsidieregeling?: string | null;
  beschikking_nummer?: string | null;
  status?: OpdrachtStatus;
  referentie?: string | null;
  startdatum?: string | null;
  einddatum?: string | null;
}

export interface OpdrachtFilters {
  begrotingsjaar?: number;
  /** With begrotingsjaar: also what still runs from earlier years. */
  doorlopend?: boolean;
  type?: string;
  status?: string;
  instrument_id?: string;
  opdrachtnemer_eenheid_id?: string;
  opdrachtgever_id?: string;
  verantwoordelijke_id?: string;
}

// Financieel Overzicht
export interface FinancieelJaar {
  begrotingsjaar: number;
  budget: number;
  gerealiseerd: number;
  volgend_jaar_benodigd: number;
  volgend_jaar_aangevraagd: number;
  opdracht_count: number;
}

export interface FinancieelOverzicht {
  node_id: string;
  node_title: string;
  node_type: string;
  totaal_budget: number;
  totaal_gerealiseerd: number;
  uitnutting_percentage?: number | null;
  per_jaar: FinancieelJaar[];
}

// Lead Stage enum and labels.
// De stage-waarde van een lead is sinds de per-initiatief-kolommen-feature
// geen vaste enum meer; eigenaren kunnen kolommen toevoegen/verwijderen via
// `LeadColumn`. Deze enum + de DEFAULT_LEAD_COLUMNS hieronder dienen als
// fallback voor orphan-leads (geen initiatief) en als loading-placeholder.
export enum LeadStage {
  INBOX = 'inbox',
  VERKENNEN = 'verkennen',
  EERSTE_GESPREK = 'eerste_gesprek',
  INTERNE_CHECK = 'interne_check',
  FOLLOW_UP = 'follow_up',
  IN_THE_POCKET = 'in_the_pocket',
  KOELKAST = 'koelkast',
  /** Alleen bij initiatieven met casussen: hier komt de lead van een afgeronde casus. */
  DONE = 'done',
  AFGEWEZEN = 'afgewezen',
}

/** Wiens keuze het was om iets in de koelkast te zetten of af te wijzen. */
export type StilstandDoor = 'ons' | 'organisatie';

/** Wat er uit een lead kwam toen hij gesloten werd. */
export type Uitkomst = 'initiatief' | 'doorverwezen' | 'doodgelopen' | 'niet_relevant';

export const UITKOMST_LABELS: Record<Uitkomst, string> = {
  initiatief: 'Werd een initiatief',
  doorverwezen: 'Doorverwezen',
  doodgelopen: 'Liep dood',
  niet_relevant: 'Niet relevant',
};

/**
 * De toelichting bij een lead in de koelkast of gesloten. In de koelkast horen
 * reden, door en datum erbij; bij sluiten mag alles leeg, en is er de uitkomst.
 */
export interface Stilstand {
  reden?: string;
  door?: StilstandDoor;
  verwacht_terug?: string | null;
  uitkomst?: Uitkomst;
}

export interface LeadColumn {
  id: string;
  initiatief_id: string;
  name: string;
  slug: string;
  sort_order: number;
  color: string;
  is_active_stage: boolean;
  is_public_visible: boolean;
  lead_count: number;
  created_at: string;
  updated_at: string | null;
}

// Record<string, ...> ipv Record<LeadStage, ...> zodat call-sites die met
// een willekeurige slug-string indexeren (per-initiatief custom kolommen)
// geen TS-fout krijgen. Onbekende slugs returnen `undefined` — gebruik
// `?? slug` als fallback om de raw slug te tonen.
export const LEAD_STAGE_LABELS: Record<string, string> = {
  [LeadStage.INBOX]: 'Inbox',
  [LeadStage.VERKENNEN]: 'Verkennen',
  [LeadStage.EERSTE_GESPREK]: 'Eerste gesprek',
  [LeadStage.INTERNE_CHECK]: 'Interne check',
  [LeadStage.FOLLOW_UP]: 'Follow-up',
  [LeadStage.IN_THE_POCKET]: 'In the pocket',
  [LeadStage.KOELKAST]: 'Koelkast',
  [LeadStage.DONE]: 'Done',
  [LeadStage.AFGEWEZEN]: 'Afgewezen',
};

/**
 * Default column color per lead stage, as an nldd-tag color name.
 *
 * Mirrors the defaults in `backend/bouwmeester/schema/lead_column.py`, which
 * validates `LeadColumn.color` against the same closed set.
 * `leadColumnTagColor()` rejects anything outside the set, so a column with an
 * unknown color name renders grey.
 */
const LEAD_STAGE_COLORS: Record<string, string> = {
  [LeadStage.INBOX]: 'lintblauw',
  [LeadStage.VERKENNEN]: 'hemelblauw',
  [LeadStage.EERSTE_GESPREK]: 'geel',
  [LeadStage.INTERNE_CHECK]: 'oranje',
  [LeadStage.FOLLOW_UP]: 'paars',
  [LeadStage.IN_THE_POCKET]: 'success',
  [LeadStage.KOELKAST]: 'neutral',
};

const LEAD_STAGE_ORDER: LeadStage[] = [
  LeadStage.INBOX,
  LeadStage.VERKENNEN,
  LeadStage.EERSTE_GESPREK,
  LeadStage.INTERNE_CHECK,
  LeadStage.FOLLOW_UP,
  LeadStage.IN_THE_POCKET,
  LeadStage.KOELKAST,
];

// Fallback-kolommen voor leads zonder initiatief en voor de loading-flow van
// `useLeadColumns`. Spiegelt de defaults uit `backend/schema/lead_column.py`.
export const DEFAULT_LEAD_COLUMNS: LeadColumn[] = LEAD_STAGE_ORDER.map(
  (slug, idx) => ({
    id: `default-${slug}`,
    initiatief_id: '',
    name: LEAD_STAGE_LABELS[slug],
    slug,
    sort_order: idx,
    color: LEAD_STAGE_COLORS[slug],
    is_active_stage: ![
      LeadStage.INBOX,
      LeadStage.IN_THE_POCKET,
      LeadStage.KOELKAST,
    ].includes(slug),
    is_public_visible: [
      LeadStage.EERSTE_GESPREK,
      LeadStage.INTERNE_CHECK,
      LeadStage.FOLLOW_UP,
      LeadStage.IN_THE_POCKET,
    ].includes(slug),
    lead_count: 0,
    created_at: new Date(0).toISOString(),
    updated_at: null,
  }),
);

export enum LeadActivityType {
  NOTE = 'note',
  STAGE_CHANGE = 'stage_change',
  MEETING = 'meeting',
  CALL = 'call',
  EMAIL = 'email',
  EVALUATIE = 'evaluatie',
}

export const LEAD_ACTIVITY_TYPE_LABELS: Record<LeadActivityType, string> = {
  [LeadActivityType.NOTE]: 'Notitie',
  [LeadActivityType.STAGE_CHANGE]: 'Fase gewijzigd',
  [LeadActivityType.MEETING]: 'Meeting',
  [LeadActivityType.CALL]: 'Telefoongesprek',
  [LeadActivityType.EMAIL]: 'E-mail',
  [LeadActivityType.EVALUATIE]: 'Evaluatie',
};

export interface LeadAssigneeSummary {
  id: string;
  naam: string;
}

export interface LeadInitiatiefSummary {
  id: string;
  naam: string;
  kleur: string | null;
}

export interface OrganisatieEenheidSummary {
  id: string;
  naam: string;
  type: string | null;
  afkorting?: string | null;
}

export interface LeadAttachment {
  id: string;
  lead_id: string;
  soort: 'file' | 'link';
  bestandsnaam: string | null;
  content_type: string | null;
  bestandsgrootte: number | null;
  url: string | null;
  source: 'upload' | 'mattermost';
  source_ref: string | null;
  bestand_beschikbaar: boolean;
  created_at: string;
}

export interface LeadContact {
  id: string;
  person_id: string;
  person_naam: string;
  person_functie?: string | null;
  person_expertise?: string | null;
  rol: string;
  created_at: string;
}

export interface LeadNode {
  id: string;
  node_id: string;
  node_title: string;
  node_type: string;
  created_at: string;
}

export interface LeadActivity {
  id: string;
  lead_id: string;
  author_id: string | null;
  author_naam: string | null;
  content: string;
  activity_type: LeadActivityType;
  metadata_: Record<string, unknown>;
  uitkomst: string | null;
  vervolgacties: string | null;
  created_at: string;
}

export interface Lead {
  id: string;
  title: string;
  description: string | null;
  organization: string | null;
  organisatie_eenheid_id: string | null;
  organisatie_eenheid: OrganisatieEenheidSummary | null;
  stage: string;
  assignee_id: string | null;
  assignee: LeadAssigneeSummary | null;
  brought_by_id: string | null;
  brought_by: LeadAssigneeSummary | null;
  initiatief_id: string | null;
  initiatief: LeadInitiatiefSummary | null;
  next_action: string | null;
  next_action_date: string | null;
  tags: string[];
  sort_order: number;
  raw_intake_text: string | null;
  engagement_type: EngagementType | null;
  score_strategisch: number | null;
  score_politiek: number | null;
  score_positie: number | null;
  public_visible: boolean;
  public_title: string | null;
  public_summary: string | null;
  attachment_count: number;
  contact_names: string[];
  created_at: string;
  updated_at: string | null;
  /** In de kolommen Koelkast en Afgewezen: wiens keuze, waarom, en wanneer terug verwacht. */
  stilstand_door?: StilstandDoor | null;
  stilstand_reden?: string | null;
  stilstand_verwacht_terug?: string | null;
  /** Bij een gesloten lead: wat eruit kwam, als iemand dat invulde. */
  uitkomst?: Uitkomst | null;
  /** Gevuld als uit deze lead een casus is gestart; de kolom volgt dan de casus, de rest blijft bewerkbaar. */
  casus_id?: string | null;
}

/** Wat er al is dat op een nieuwe lead lijkt. */
export interface Vergelijkbaar {
  leads: Lead[];
  initiatieven: LeadInitiatiefSummary[];
}

/** Een Kamerstuk, nieuwsbericht of bekendmaking over een lead. */
export interface LeadStuk {
  id: string;
  type: string;
  titel: string;
  datum: string | null;
  document_url: string | null;
  /** Waardoor het hier staat; leeg als iemand het met de hand koppelde. */
  termen: string[];
}

export interface LeadTerm {
  id: string;
  term: string;
}

export interface LeadStukken {
  stukken: LeadStuk[];
  totaal: number;
  /** De zoektermen die de lead zelf volgt. */
  volgt: LeadTerm[];
}

export type GitHubLinkType =
  | "branch"
  | "pull_request"
  | "issue"
  | "repo"
  | "workflow_run"
  | "other";

export interface LeadGitHubLink {
  id: string;
  scope_type: string;
  scope_id: string;
  url: string;
  link_type: GitHubLinkType;
  owner: string;
  repo: string;
  ref: string | null;
  title: string | null;
  created_by_id: string | null;
  created_at: string;
}

export interface LeadDetail extends Lead {
  activities: LeadActivity[];
  attachments: LeadAttachment[];
  contacts: LeadContact[];
  linked_nodes: LeadNode[];
  github_links: LeadGitHubLink[];
}

// Casus: wat begint als een lead de trechter uit is. De fases staan per
// initiatief in de casusfunnel (initiatief.casus_fases), zie backend
// schema/casus_fases.py; casus.fase is een fase-id uit die lijst.

/** Eén fase van de casusfunnel van een initiatief. */
export interface CasusFaseDef {
  id: string;
  naam: string;
  /** Een nldd-tag-kleur, zoals bij de funnel-kolommen van de leads. */
  kleur: string;
  /** Wat er in deze fase gebeurt. */
  omschrijving?: string | null;
  /** Wanneer een casus door mag (bij de laatste fase: wanneer hij klaar is). */
  door_als?: string | null;
}

/**
 * Eén vast overleg van het team, voor het ritme op de weergave RegelRitme
 * (backend schema/overleggen.py). Tekst om te lezen, geen agenda.
 */
export interface Overleg {
  id: string;
  naam: string;
  /** Vrije tekst, zoals "om de week, di 9.00 tot 11.00". */
  wanneer?: string | null;
  wie?: string | null;
  waarvoor?: string | null;
  /** Uit als het overleg besloten is maar het moment nog niet vastligt. */
  vastgesteld: boolean;
}

/** Een wens voor Bouwmeester: een klein ticket, suggestie of bug (backend schema/wensen.py). */
export interface Wens {
  id: string;
  soort: 'suggestie' | 'bug';
  titel: string;
  /** Rich text. */
  toelichting?: string | null;
  gemeld_door?: string | null;
  /** ISO-datum. */
  gemeld_op?: string | null;
}

/** De lead-kolom van waaruit een casus mag starten (dummy-regel, zie backend). */
export const CASUS_START_STAGE = 'in_the_pocket';

/** Een interne casus of een satellietcasus; vervangt de vraag naar de as. */
export const CASUS_TYPE_LABELS: Record<string, string> = {
  intern: 'Interne casus',
  satelliet: 'Satellietcasus',
};

/** Het soort antwoord op een startvraag (backend schema/startvragen.py). */
export type Antwoordtype = 'ja_nee' | 'een_keuze' | 'meer_keuzes' | 'vrij';

export const ANTWOORDTYPE_LABELS: Record<Antwoordtype, string> = {
  ja_nee: 'Ja of nee',
  een_keuze: 'Eén keuze',
  meer_keuzes: 'Meer keuzes',
  vrij: 'Vrij antwoord',
};

/** Eén startvraag van een initiatief, te beheren in de instellingen. */
export interface Startvraag {
  id: string;
  vraag: string;
  antwoordtype: Antwoordtype;
  /** Alleen bij een of meer keuzes. */
  opties: string[];
  verplicht: boolean;
  op_kaartje: boolean;
}

/** Het antwoord op één startvraag; vraag en antwoordtype legt de backend erbij vast. */
export interface StartAntwoord {
  vraag_id: string;
  vraag?: string;
  antwoordtype?: Antwoordtype;
  waarde?: boolean | string | string[] | null;
}

/** Eén acceptatiecriterium zoals het team het bij de start naliep. */
export interface AcceptatieCriterium {
  criterium: string;
  akkoord: boolean;
  opmerking?: string | null;
}

export interface Startvoorwaarden {
  /** Het antwoord op de vaste vraag: intern of satelliet. */
  casustype?: 'intern' | 'satelliet';
  /** De antwoorden op de andere startvragen van het initiatief. */
  antwoorden?: StartAntwoord[];
  /** Vervallen vraag; alleen nog bij oudere casussen. */
  as?: 'onderzoeksvragen' | 'toepassing';
  toelichting?: string | null;
  /** Momentopname van de acceptatiecriteria (alleen bij een satellietcasus). */
  acceptatiecriteria?: AcceptatieCriterium[];
  /** Momentopname van de starteisen van de gekozen soorten. */
  start_eisen?: SoortEis[];
}

/**
 * Eén eis van een casussoort zoals het team hem naliep, bij de start of het
 * afronden. De client stuurt soort_id, eis, akkoord en opmerking; de naam
 * van de soort vult de server in.
 */
export interface SoortEis {
  soort_id: string;
  soort?: string;
  eis: string;
  akkoord: boolean;
  opmerking?: string | null;
}

/** Een soort casus zoals hij op een casus staat. */
export interface CasusSoortSummary {
  id: string;
  naam: string;
  /** Een nldd-tag-kleur, zoals bij de funnel-kolommen. */
  kleur: string;
  /** Wat deze soort betekent: bij het kiezen en als tooltip op het label. */
  uitleg?: string | null;
  /** Wat je nagaat bij de start van een casus van deze soort. */
  start_eisen?: string[];
  /** Wat af moet zijn als een casus van deze soort klaar is. */
  eind_eisen?: string[];
}

/** Een soort casus in de instellingen van een initiatief. */
export interface CasusSoort extends CasusSoortSummary {
  initiatief_id: string;
  sort_order: number;
  /** In detail: hoe ver we een casus van deze soort brengen. */
  hoe_ver?: string | null;
  casus_count: number;
  created_at: string;
}

export interface Casus {
  id: string;
  lead_id: string;
  initiatief_id?: string | null;
  initiatief?: { id: string; naam: string; kleur?: string | null } | null;
  title: string;
  description?: string | null;
  organization?: string | null;
  /** Een fase-id uit de casusfunnel van het initiatief. */
  fase: string;
  startvoorwaarden: Partial<Startvoorwaarden>;
  /** De eindeisen zoals het team ze naliep in de laatste fase; leeg is nog niet. */
  eind_eisen?: SoortEis[];
  /** In de koelkast als dit gezet is; de fase blijft staan. */
  koelkast_sinds?: string | null;
  /** Waarom de casus in de koelkast staat. */
  koelkast_reden?: string | null;
  /** Wanneer we verwachten dat hij er weer uit komt, YYYY-MM-DD. */
  koelkast_verwacht_terug?: string | null;
  /** Wiens keuze de koelkast was; leeg bij oudere casussen. */
  koelkast_door?: StilstandDoor | null;
  /** Afgewezen als dit gezet is; ook dan blijft de fase staan. */
  afgewezen_sinds?: string | null;
  afgewezen_reden?: string | null;
  afgewezen_door?: StilstandDoor | null;
  /** Wat het team leerde, vastgelegd bij het afronden. Blijft binnen. */
  lessen?: string | null;
  /** Naar buiten: de tekst voor buiten en wanneer vrijgegeven (leeg is binnen). */
  public_title?: string | null;
  public_resultaat?: string | null;
  public_lessen?: string | null;
  published_at?: string | null;
  started_by_id?: string | null;
  trekker_naam?: string | null;
  team_count: number;
  issue_count: number;
  issue_done_count: number;
  created_at: string;
  updated_at?: string | null;
  /** De soorten (tags) van de casus. */
  soorten?: CasusSoortSummary[];
}

export interface CasusTeamlid {
  id: string;
  person_id: string;
  person_naam: string;
  person_functie?: string | null;
  rol: string;
  created_at: string;
}

export interface CasusDetail extends Casus {
  lead?: { id: string; title: string; stage: string; organization?: string | null } | null;
  team: CasusTeamlid[];
  /** De DoD die voor deze casus geldt (initiatief of default). */
  dod_items: string[];
}

export interface CasusStart {
  lead_id: string;
  startvoorwaarden: Startvoorwaarden;
  trekker_id?: string | null;
  teamlid_ids?: string[];
  /** Casussoorten van het initiatief. */
  soort_ids?: string[];
}

/** Een casus in de koelkast zetten: waarom, en wanneer hij er naar verwachting uit komt. */
export interface CasusKoelkast {
  reden: string;
  door: StilstandDoor;
  verwacht_terug: string;
}

/** Een casus afwijzen: waarom, en wiens keuze het was. */
export interface CasusAfwijzing {
  reden: string;
  door: StilstandDoor;
}

export interface CasusUpdate {
  title?: string;
  description?: string | null;
  organization?: string | null;
  fase?: string;
  startvoorwaarden?: Startvoorwaarden;
  /** De eindeisen zoals het team ze naliep, meestal samen met de laatste fase. */
  eind_eisen?: SoortEis[];
  /** Wat het team leerde; blijft binnen. */
  lessen?: string | null;
  /** In de koelkast staat de fase vast; dit haalt hem er in dezelfde wijziging uit. */
  uit_koelkast?: boolean;
  /** Net zo voor een afgewezen casus. */
  heropen?: boolean;
}

/** Een afgeronde casus vrijgeven voor buiten. */
export interface CasusPubliek {
  public_title: string;
  public_resultaat: string;
  public_lessen?: string | null;
}

export interface LeadCreate {
  title: string;
  description?: string | null;
  organization?: string | null;
  organisatie_eenheid_id?: string | null;
  stage?: string;
  assignee_id?: string | null;
  brought_by_id?: string | null;
  next_action?: string | null;
  next_action_date?: string | null;
  raw_intake_text?: string | null;
  initiatief_id?: string | null;
  engagement_type?: EngagementType | null;
  score_strategisch?: number | null;
  score_politiek?: number | null;
  score_positie?: number | null;
  public_visible?: boolean | null;
  public_title?: string | null;
  public_summary?: string | null;
  created_at?: string | null;
}

export interface LeadUpdate {
  title?: string;
  description?: string | null;
  organization?: string | null;
  organisatie_eenheid_id?: string | null;
  stage?: string;
  /** Bij Koelkast en Afgewezen: wie en waarom. */
  stilstand?: Stilstand;
  assignee_id?: string | null;
  brought_by_id?: string | null;
  next_action?: string | null;
  next_action_date?: string | null;
  raw_intake_text?: string | null;
  initiatief_id?: string | null;
  engagement_type?: EngagementType | null;
  score_strategisch?: number | null;
  score_politiek?: number | null;
  score_positie?: number | null;
  public_visible?: boolean | null;
  public_title?: string | null;
  public_summary?: string | null;
}

export interface LeadActivityCreate {
  content: string;
  activity_type?: LeadActivityType;
  uitkomst?: string | null;
  vervolgacties?: string | null;
}

export interface LeadMetrics {
  total: number;
  by_stage: Record<string, number>;
  stale_count: number;
}

export interface LeadFilters {
  stage?: string;
  tag?: string;
  assignee_id?: string;
  date_from?: string;
  date_to?: string;
  next_action_filter?: string;  // "overdue" | "today" | "this_week" | "due" (overdue and this week, active leads only)
  sort_by?: string;  // "created_at" | "updated_at" | "next_action_date" | "stage"
  initiatief_id?: string;
}

export interface LeadTimelineEvent {
  id: string;
  lead_id: string;
  lead_title: string;
  event_type: 'created' | 'stage_change' | 'note' | 'meeting' | 'call' | 'email';
  timestamp: string;
  actor_naam: string | null;
  content: string | null;
  from_stage: string | null;
  to_stage: string | null;
  organization: string | null;
  stage: string;
  assignee_naam: string | null;
}

export interface LeadTimelineResponse {
  events: LeadTimelineEvent[];
  total: number;
  earliest: string | null;
  latest: string | null;
}

// ---------------------------------------------------------------------------
// Initiatief
// ---------------------------------------------------------------------------

export interface Initiatief {
  id: string;
  naam: string;
  slug: string | null;
  beschrijving: string | null;
  kleur: string | null;
  funnel_enabled: boolean;
  public_page_enabled: boolean;
  /** Tabs Casussen (en Backlog) en casus starten; standaard uit. */
  casussen_enabled: boolean;
  /** Tab met de rollen van het initiatief en het werk per persoon; standaard uit. */
  rollen_enabled?: boolean;
  score_strategisch_label: string | null;
  score_politiek_label: string | null;
  score_positie_label: string | null;
  /** Definition of Done, teamstandaard; leeg = de dummy-default van de backend. */
  dod_items: string[];
  /** Wat het team bij het starten van een casus naloopt; leeg = geen criteria. */
  acceptatiecriteria?: string[];
  /** De startvragen die gelden: de eigen lijst, anders de standaardlijst. */
  startvragen?: Startvraag[];
  /** De casusfunnel die geldt: de eigen fases, anders het voorstel. */
  casus_fases?: CasusFaseDef[];
  created_by_id: string | null;
  created_at: string;
  updated_at: string | null;
}

/** An initiatief as the overview lists it, with what is in it. */
export interface InitiatiefListItem extends Initiatief {
  lead_count: number;
  /** Leads in a column marked as an active stage. */
  active_lead_count: number;
  member_count: number;
  last_published_at: string | null;
}

export interface InitiatiefCreate {
  naam: string;
  beschrijving?: string | null;
  kleur?: string | null;
}

export interface InitiatiefUpdate {
  naam?: string;
  beschrijving?: string | null;
  kleur?: string | null;
}

export interface InitiatiefSettingsUpdate {
  slug?: string | null;
  funnel_enabled?: boolean;
  public_page_enabled?: boolean;
  casussen_enabled?: boolean;
  rollen_enabled?: boolean;
  score_strategisch_label?: string | null;
  score_politiek_label?: string | null;
  score_positie_label?: string | null;
  dod_items?: string[];
  acceptatiecriteria?: string[];
  /** De casusfunnel; een lege lijst zet het voorstel terug. */
  casus_fases?: CasusFaseDef[];
  /** De startvragen; een lege lijst zet de standaardlijst terug. */
  startvragen?: Startvraag[];
  /** De vaste overleggen; een lege lijst haalt ze weg. */
  overleggen?: Overleg[];
  /** De punten die nog openstaan; een lege lijst haalt ze weg. */
  open_punten?: string[];
  /** Wensen voor Bouwmeester: de hele lijst, een lege lijst haalt ze weg. */
  wensen?: Wens[];
}

/** Het onderzoeksverslag bij een onderzoeksvraag, zoals leden het zien. */
export interface Onderzoeksverslag {
  id: string;
  bestandsnaam: string;
  content_type: string;
  bestandsgrootte: number;
  uploaded_by_naam: string | null;
  created_at: string;
  updated_at: string | null;
  /** Akkoord om naar buiten te gaan; leeg is binnen. */
  openbaar_op: string | null;
  openbaar_door_naam: string | null;
}

/** Een openbaar verslag zoals het buiten staat: alleen wat nodig is om het te downloaden. */
export interface PubliekVerslag {
  id: string;
  bestandsnaam: string;
  content_type: string;
  bestandsgrootte: number;
}

/** Een vrijgegeven onderzoeksvraag zoals hij naar buiten gaat: alleen de publieke tekst. */
export interface PubliekeVraag {
  id: string;
  vraag: string;
  antwoord: string;
  published_at: string;
  /** Het onderzoeksverslag, als het openbaar is. */
  verslag?: PubliekVerslag | null;
}

/** Voor de tab Updates: stond de vraag al in een gepubliceerde update? */
export interface VrijgegevenVraag extends PubliekeVraag {
  in_gepubliceerde_update: boolean;
}

/** Een vrijgegeven, afgeronde casus zoals hij naar buiten gaat. */
export interface PubliekeCasus {
  id: string;
  titel: string;
  resultaat: string;
  lessen: string | null;
  published_at: string;
}

/** Tab Updates: een afgeronde onderzoeksvraag, binnen en buiten. Alleen voor leden. */
export interface KlaarVraag {
  id: string;
  /** Leeg bij een vraag zonder casus. */
  casus_id: string | null;
  casus_titel: string | null;
  titel: string;
  public_title: string | null;
  public_answer: string | null;
  published_at: string | null;
  in_gepubliceerde_update: boolean;
  verslag_openbaar: boolean;
}

/** Tab Updates: een afgeronde casus met zijn lessen en de tekst voor buiten. */
export interface KlaarCasus {
  id: string;
  titel: string;
  lessen: string | null;
  public_title: string | null;
  public_resultaat: string | null;
  public_lessen: string | null;
  published_at: string | null;
  in_gepubliceerde_update: boolean;
  afgerond_op: string | null;
}

/** Waar een update op voortbouwt. */
export interface KlaarOmTeDelen {
  vragen: KlaarVraag[];
  casussen: KlaarCasus[];
}

export interface InitiatiefUpdatePost {
  id: string;
  initiatief_id: string;
  titel: string;
  body: string | null;
  published_at: string | null;
  published_by_id: string | null;
  published_by_naam: string | null;
  /** De beantwoorde onderzoeksvragen die de update meeneemt. */
  vragen: PubliekeVraag[];
  /** De afgeronde casussen die de update meeneemt. */
  casussen: PubliekeCasus[];
  created_at: string;
  updated_at: string | null;
}

export interface InitiatiefUpdatePostCreate {
  titel: string;
  body?: string | null;
  publish?: boolean;
  vraag_ids?: string[];
  casus_ids?: string[];
}

export interface InitiatiefUpdatePostEdit {
  titel?: string;
  body?: string | null;
  /** Vervangt de hele lijst; weglaten laat hem staan. */
  vraag_ids?: string[];
  casus_ids?: string[];
}

/** Een beantwoorde vraag op de publieke pagina. */
export interface PublicVraag {
  vraag: string;
  antwoord: string;
  published_at: string;
  /** Het onderzoeksverslag, als het openbaar is. */
  verslag?: PubliekVerslag | null;
}

/** Een afgeronde casus op de publieke pagina. */
export interface PublicAfgerondeCasus {
  titel: string;
  resultaat: string;
  lessen: string | null;
  published_at: string;
}

export interface PublicInitiatiefUpdate {
  titel: string;
  body: string | null;
  published_at: string;
  vragen: PublicVraag[];
  casussen?: PublicAfgerondeCasus[];
}

export interface LeadUpdatePost {
  id: string;
  lead_id: string;
  titel: string;
  body_internal: string | null;
  body_public: string | null;
  mail_subject: string | null;
  mail_to: string[] | null;
  mail_cc: string[] | null;
  published_at: string | null;
  published_by_id: string | null;
  published_by_naam: string | null;
  created_at: string;
  updated_at: string | null;
}

export interface LeadUpdatePostCreate {
  titel: string;
  body_internal?: string | null;
  body_public?: string | null;
  mail_subject?: string | null;
  mail_to?: string[] | null;
  mail_cc?: string[] | null;
  source_raw_text?: string | null;
  publish?: boolean;
}

export interface LeadUpdatePostEdit {
  titel?: string;
  body_internal?: string | null;
  body_public?: string | null;
  mail_subject?: string | null;
  mail_to?: string[] | null;
  mail_cc?: string[] | null;
}

export interface LeadUpdateExtractResult {
  titel: string | null;
  body_internal: string | null;
  body_public: string | null;
  mail_subject: string | null;
  suggested_to: string[];
  suggested_cc: string[];
}

export interface PublicLeadUpdate {
  titel: string;
  body_public: string | null;
  published_at: string;
}

export interface PublicCasus {
  titel: string;
  samenvatting: string | null;
  updates: PublicLeadUpdate[];
}

export interface PublicInitiatief {
  naam: string;
  slug: string;
  beschrijving: string | null;
  kleur: string | null;
  updates: PublicInitiatiefUpdate[];
  casussen: PublicCasus[];
  beantwoorde_vragen: PublicVraag[];
  afgeronde_casussen?: PublicAfgerondeCasus[];
}

export type EngagementType =
  | 'intern_oppakken'
  | 'voorbereiden_eigen_team'
  | 'betrokken_houden'
  | 'verkenning'
  | 'nog_te_bepalen';

export const ENGAGEMENT_TYPE_LABELS: Record<EngagementType, string> = {
  intern_oppakken: 'Intern oppakken',
  voorbereiden_eigen_team: 'Voorbereiden eigen team',
  betrokken_houden: 'Betrokken houden',
  verkenning: 'Verkenning (spike)',
  nog_te_bepalen: 'Nog te bepalen',
};

export type StakeholderHouding =
  | 'tegen'
  | 'kritisch'
  | 'neutraal'
  | 'welwillend'
  | 'voorstander';

export const STAKEHOLDER_HOUDING_LABELS: Record<StakeholderHouding, string> = {
  tegen: 'Tegen',
  kritisch: 'Kritisch',
  neutraal: 'Neutraal',
  welwillend: 'Welwillend',
  voorstander: 'Voorstander',
};

export type StakeholderScopeType = 'corpus_node' | 'initiatief';

export interface StakeholderAssessment {
  id: string;
  person_id: string;
  person_naam: string;
  scope_type: StakeholderScopeType;
  scope_id: string;
  belang: number | null;
  houding: StakeholderHouding | null;
  invloed: number | null;
  notitie: string | null;
  assessed_by_id: string | null;
  assessed_by_naam: string | null;
  assessed_at: string | null;
  created_at: string;
  updated_at: string | null;
}

export interface StakeholderAssessmentCreate {
  person_id: string;
  scope_type: StakeholderScopeType;
  scope_id: string;
  belang?: number | null;
  houding?: StakeholderHouding | null;
  invloed?: number | null;
  notitie?: string | null;
}

export interface StakeholderAssessmentUpdate {
  belang?: number | null;
  houding?: StakeholderHouding | null;
  invloed?: number | null;
  notitie?: string | null;
}

export interface InitiatiefMember {
  initiatief_id: string;
  person_id: string;
  person_naam: string;
  rol: string;
  created_at: string;
}

export interface InitiatiefEenheid {
  initiatief_id: string;
  eenheid_id: string;
  eenheid_naam: string;
  rol: string;
  created_at: string;
}

export interface InitiatiefDetail extends Initiatief {
  members: InitiatiefMember[];
  eenheden: InitiatiefEenheid[];
  access_level: 'eigenaar' | 'contributor' | 'viewer' | null;
  /** De standaard-DoD die geldt zolang dod_items leeg is. */
  dod_standaard?: string[];
  /** Het voorstel voor de casusfunnel, om naar terug te gaan. */
  casus_fases_voorstel?: CasusFaseDef[];
  /** Of de funnel het voorstel is (geen eigen fases). */
  casus_fases_is_voorstel?: boolean;
  // Voor de weergave RegelRitme. Alleen in de detailrespons (en het antwoord op
  // opslaan), niet in het overzicht: InitiatiefListItem heeft ze niet.
  /** Het ritme: de vaste overleggen van het team; leeg = nog niets vastgelegd. */
  overleggen?: Overleg[];
  /** De punten die het team nog moet bespreken of besluiten. */
  open_punten?: string[];
  /** Wensen om Bouwmeester zelf aan te passen. */
  wensen?: Wens[];
}

/**
 * The closed set `Initiatief.kleur` may hold, mirrored by hand from backend
 * `schema.kleuren.NLDD_COLORS`. These are nldd color names, not CSS:
 * `nldd-tag` and `nldd-icon` paint their own accessible fill and content color
 * per name. A subset of the 23 the backend accepts, so the picker stays a
 * choice rather than a catalogue; a stored value outside it still renders,
 * since the helpers in `components/initiatieven/initiatiefColors.ts` validate
 * against the full backend set.
 */
export const INITIATIEF_COLORS = [
  'lintblauw',
  'hemelblauw',
  'groen',
  'mosgroen',
  'geel',
  'oranje',
  'rood',
  'robijnrood',
  'paars',
  'violet',
  'roze',
  'bruin',
] as const;

export interface LeadParseResult {
  title: string | null;
  organization: string | null;
  description: string | null;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  original_date: string | null;
  suggested_tags: string[];
  addressed_to: string | null;
}

// Community Graph types (used by LeadGraphView / CommunityGraph)
export interface CommunityGraphNode {
  // prefixed: "lead-xxx", "person-xxx", "oe-xxx", "node-xxx", "swv-xxx"
  id: string;
  node_type:
    | 'lead'
    | 'person'
    | 'organisation'
    | 'corpus_node'
    | 'samenwerkingsverband';
  label: string;
  stage?: string | null;
  initiatief_id?: string | null;
  functie?: string | null;
  expertise?: string | null;
  person_role?: 'intern' | 'extern' | null;
  org_type?: string | null;
  org_role?: 'intern' | 'extern' | null;
  samenwerkingsverband_type?: string | null;
  corpus_node_type?: string | null;
}

export interface CommunityGraphEdge {
  id: string;
  source: string;
  target: string;
  edge_type: string;
  label?: string | null;
}

export interface CommunityGraphResponse {
  nodes: CommunityGraphNode[];
  edges: CommunityGraphEdge[];
}

// ---------------------------------------------------------------------------
// Samenwerkingsverband (programma | werkgroep | stuurgroep | taskforce | ...)
// ---------------------------------------------------------------------------

export type SamenwerkingsverbandType =
  | 'programma'
  | 'werkgroep'
  | 'opschalingsticket'
  | 'ketenproject'
  | 'stuurgroep'
  | 'taskforce'
  | 'innovatiebudget'
  | 'community_of_practice'
  | 'pilot'
  | 'convenant'
  | 'commissie'
  | 'raad';

export const SAMENWERKINGSVERBAND_TYPE_LABELS: Record<string, string> = {
  programma: 'Programma',
  werkgroep: 'Werkgroep',
  opschalingsticket: 'Opschalingsticket',
  ketenproject: 'Ketenproject',
  stuurgroep: 'Stuurgroep',
  taskforce: 'Taskforce',
  innovatiebudget: 'Innovatiebudget',
  community_of_practice: 'Community of Practice',
  pilot: 'Pilot',
  convenant: 'Convenant',
  commissie: 'Commissie',
  raad: 'Raad',
};

export const SAMENWERKINGSVERBAND_TYPE_BADGE_COLORS: Record<string, EntityColor> = {
  programma: 'paars',
  werkgroep: 'hemelblauw',
  opschalingsticket: 'geel',
  ketenproject: 'mosgroen',
  stuurgroep: 'violet',
  taskforce: 'rood',
  innovatiebudget: 'groen',
  community_of_practice: 'lintblauw',
  pilot: 'oranje',
  convenant: 'donkerblauw',
  commissie: 'roze',
  raad: 'coolgray',
};

export const SAMENWERKINGSVERBAND_TYPE_OPTIONS: { value: string; label: string }[] =
  Object.entries(SAMENWERKINGSVERBAND_TYPE_LABELS).map(([value, label]) => ({
    value,
    label,
  }));

export interface Samenwerkingsverband {
  id: string;
  naam: string;
  type: string;
  beschrijving?: string | null;
  start_datum?: string | null;
  eind_datum?: string | null;
  created_by_id?: string | null;
  created_at: string;
  updated_at?: string | null;
  aantal_leden: number;
}

export interface SamenwerkingsverbandCreate {
  naam: string;
  type: string;
  beschrijving?: string;
  start_datum?: string | null;
  eind_datum?: string | null;
}

export interface SamenwerkingsverbandUpdate {
  naam?: string;
  type?: string;
  beschrijving?: string | null;
  start_datum?: string | null;
  eind_datum?: string | null;
}

export interface SamenwerkingsverbandLid {
  id: string;
  samenwerkingsverband_id: string;
  person_id: string;
  person_naam: string;
  person_functie?: string | null;
  person_expertise?: string | null;
  rol?: string | null;
  start_datum: string;
  eind_datum?: string | null;
  created_at: string;
}

export interface SamenwerkingsverbandLidCreate {
  person_id: string;
  rol?: string | null;
  start_datum: string;
}

export interface SamenwerkingsverbandLidUpdate {
  rol?: string | null;
  start_datum?: string | null;
  eind_datum?: string | null;
}

export interface SamenwerkingsverbandDetail extends Samenwerkingsverband {
  leden: SamenwerkingsverbandLid[];
}

export interface PersoonLidmaatschap {
  id: string;
  samenwerkingsverband_id: string;
  samenwerkingsverband_naam: string;
  samenwerkingsverband_type: string;
  rol?: string | null;
  start_datum: string;
  eind_datum?: string | null;
}

// Issue: de laag tussen casus en taak. Een issue is een onderzoeksvraag of
// niet (is_onderzoeksvraag), en heeft een eigenaar. Afronden gaat via de DoD.
export enum IssueStatus {
  OPEN = 'open',
  IN_PROGRESS = 'in_progress',
  DONE = 'done',
}

export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  [IssueStatus.OPEN]: 'Open',
  [IssueStatus.IN_PROGRESS]: 'In behandeling',
  [IssueStatus.DONE]: 'Afgerond',
};

/** Hoe een issue heet in de weergave. Onderzoeksvragen zijn leidend; de rest is de uitzondering. */
export function issueSoortLabel(issue: { is_onderzoeksvraag: boolean }): string {
  return issue.is_onderzoeksvraag ? 'Onderzoeksvraag' : 'Geen onderzoeksvraag';
}

export const ISSUE_STATUS_COLORS: Record<IssueStatus, EntityColor> = {
  [IssueStatus.OPEN]: 'coolgray',
  [IssueStatus.IN_PROGRESS]: 'lintblauw',
  [IssueStatus.DONE]: 'groen',
};

export interface Issue {
  id: string;
  /** Leeg: een vraag van het initiatief, zonder casus. */
  casus_id: string | null;
  initiatief_id?: string | null;
  title: string;
  toelichting?: string | null;
  status: IssueStatus;
  /** Een onderzoeksvraag, of een ander issue. */
  is_onderzoeksvraag: boolean;
  assignee_id?: string | null;
  assignee?: { id: string; naam: string; is_agent: boolean } | null;
  sort_order: number;
  /** Afgevinkte DoD-eisen bij het afronden. */
  dod_checked: string[];
  /** Het antwoord, interne versie: voor het team. De externe versie is public_title en public_answer. */
  antwoord?: string | null;
  task_count: number;
  task_done_count: number;
  /** Naar buiten: de publieke vraag, het antwoord, en wanneer vrijgegeven. */
  public_title?: string | null;
  public_answer?: string | null;
  published_at?: string | null;
  created_at: string;
  updated_at?: string | null;
}

/** Een afgeronde onderzoeksvraag vrijgeven voor buiten. */
export interface IssuePubliek {
  public_title: string;
  public_answer: string;
}

export interface IssueCreate {
  title: string;
  toelichting?: string | null;
  status?: IssueStatus;
  is_onderzoeksvraag?: boolean;
  assignee_id?: string | null;
}

export interface IssueUpdate {
  title?: string;
  toelichting?: string | null;
  status?: IssueStatus;
  is_onderzoeksvraag?: boolean;
  assignee_id?: string | null;
  /** Verhuizen naar een andere casus van hetzelfde initiatief; null: uit de casus, naar het initiatief. */
  casus_id?: string | null;
  dod_checked?: string[];
  /** Het antwoord, interne versie; null wist het. */
  antwoord?: string | null;
}

// Opmerkingen en bijlagen op een taak (het taakdetail).
export * from './taskComments';

// --- Rollen in een initiatief ---

export interface PersoonKort {
  id: string;
  naam: string;
}

export type RolStatus = 'concept' | 'open' | 'belegd';

export const ROL_STATUS_LABELS: Record<RolStatus, string> = {
  concept: 'Concept',
  open: 'Open',
  belegd: 'Belegd',
};

export interface InitiatiefCirkel {
  id: string;
  initiatief_id: string;
  /** Leeg bij de ankercirkel van het initiatief; subcirkels komen later. */
  parent_id: string | null;
  naam: string;
  doel: string | null;
  focus: string[];
}

export interface RolInteresse {
  person: PersoonKort;
  ronde: number;
  /** Hoe iemand het voor zich ziet, in eigen woorden. */
  invulling: string | null;
  vastgelegd_door: PersoonKort | null;
  created_at: string;
}

export interface RolRaakvlak {
  id: string;
  /** De rol aan de andere kant. */
  rol: { id: string; naam: string };
  omschrijving: string | null;
}

export interface InitiatiefRol {
  id: string;
  initiatief_id: string;
  cirkel_id: string;
  naam: string;
  status: RolStatus;
  doel: string | null;
  aanspreekbaar_op: string[];
  domein: string[];
  toelichting: string | null;
  /** Vrije tekst over de rol zelf, zoals "opsplitsen" of "samenvoegen". */
  feedback: string | null;
  vervuller: PersoonKort | null;
  /** False als de vervuller het initiatief niet meer kan zien. */
  vervuller_is_lid: boolean;
  ronde: number;
  /** Interesse in de huidige toewijzingsronde; leeg bij een belegde rol. */
  interesse: RolInteresse[];
  eerdere_interesse: RolInteresse[];
  raakvlakken: RolRaakvlak[];
  sort_order: number;
  created_at: string;
  updated_at: string | null;
}

export interface InitiatiefRolInput {
  naam?: string;
  doel?: string | null;
  aanspreekbaar_op?: string[];
  domein?: string[];
  toelichting?: string | null;
  feedback?: string | null;
  /** Open zetten bij een belegde rol is opnieuw toewijzen. */
  status?: 'concept' | 'open';
  vervuller_id?: string | null;
}

export interface RollenImportResultaat {
  aangemaakt: number;
  bijgewerkt: number;
  raakvlakken: number;
  meldingen: string[];
}

export interface PersoonWerk {
  person: PersoonKort;
  is_lid: boolean;
  focus: string[];
  rollen: { id: string; naam: string; doel: string | null }[];
  interesse: { rol_id: string; rol_naam: string; invulling: string | null }[];
  leads: { id: string; title: string; stage: string; als: ('eigenaar' | 'aanbrenger')[] }[];
  casussen: { id: string; title: string; fase: string; rol: string }[];
  issues: {
    id: string;
    title: string;
    status: IssueStatus;
    is_onderzoeksvraag: boolean;
    /** Leeg bij een vraag van het initiatief zelf. */
    casus_id: string | null;
    casus_title: string | null;
  }[];
  open_taken: {
    id: string;
    title: string;
    status: TaskStatus;
    priority: TaskPriority;
    deadline: string | null;
    casus_id: string | null;
    casus_title: string | null;
    issue_id: string | null;
  }[];
}
