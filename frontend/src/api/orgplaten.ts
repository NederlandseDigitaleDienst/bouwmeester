import { apiGet, apiPost, apiPut } from '@/api/client';
import type { StoredLayout, StoredPlaat } from '@/components/orgplaat/editModel';
import type { OrgPlatenResponse } from '@/types/orgplaat';

/** Every org plate, dated ones by peildatum, then the scenarios. */
export async function getOrgplaten(): Promise<OrgPlatenResponse> {
  return apiGet<OrgPlatenResponse>('/api/orgplaten');
}

export interface OrgPlaatImportResultaat {
  aangemaakt: string[];
  bijgewerkt: string[];
  ongewijzigd: string[];
  bevroren_overgeslagen: string[];
  gekoppelde_nodes: number;
  ongekoppelde_personen: number;
}

/** Load an export file (see backend/scripts/nldd_org_export.mjs). Safe to rerun. */
export function importOrgplaten(body: unknown, kringId?: string): Promise<OrgPlaatImportResultaat> {
  const payload = { ...(body as Record<string, unknown>), ...(kringId ? { kring_id: kringId } : {}) };
  return apiPost<OrgPlaatImportResultaat>('/api/orgplaten/import', payload);
}

/** A new dated plate as a copy of the newest one, which freezes. */
export function nieuweOrgplaat(body: { slug: string; peildatum: string; nav: string; titel: string }) {
  return apiPost<unknown>('/api/orgplaten/nieuw', body);
}

export interface OrgPlaatNaam {
  node_id: string;
  label: string;
  rol: string | null;
  platen: string[];
  person_id: string | null;
  person_naam: string | null;
  suggesties: { person_id: string; naam: string }[];
  /** One suggestion, and it fits more than the first name. */
  zeker: boolean;
}

/** Every name on the plates, unlinked first, with first-name suggestions. */
export function getOrgplaatNamen(): Promise<OrgPlaatNaam[]> {
  return apiGet<OrgPlaatNaam[]>('/api/orgplaten/namen/koppelingen');
}

/** Link names to people on every plate; null removes the link. */
export function koppelOrgplaatNamen(koppelingen: Record<string, string | null>) {
  return apiPut<{ gekoppelde_nodes: number; platen: number }>('/api/orgplaten/namen/koppelingen', { koppelingen });
}

/** The stored plate (layout with refs), for the editor. */
export function getOrgplaatBron(slug: string): Promise<StoredPlaat> {
  return apiGet<StoredPlaat>(`/api/orgplaten/${encodeURIComponent(slug)}/bron`);
}

export interface OrgPlaatWijziging {
  nav?: string;
  titel?: string;
  bijschrift?: string;
  bijschrift_abd?: string | null;
  viewbox_hoogte?: number;
  layout?: StoredLayout;
  /** Required on a frozen plate: what was wrong on its date. */
  correctie_notitie?: string;
  /** The state this change was made on; the backend refuses (409) when it moved on. */
  basis_sha256?: string;
  /** What changed, kept with the version. */
  notitie?: string;
}

export function updateOrgplaat(slug: string, body: OrgPlaatWijziging): Promise<StoredPlaat> {
  return apiPut<StoredPlaat>(`/api/orgplaten/${encodeURIComponent(slug)}`, body);
}

export interface OrgPlaatVersie {
  id: string;
  gemaakt_op: string;
  notitie: string | null;
  bron: 'bouwmeester' | 'nldd-org';
  door: string | null;
}

export interface OrgPlaatVersieDetail extends OrgPlaatVersie {
  nav: string;
  titel: string;
  bijschrift: string;
  bijschrift_abd: string | null;
  viewbox_hoogte: number;
  layout: StoredLayout;
}

/** Every saved state of a plate, newest first. */
export function getOrgplaatVersies(slug: string): Promise<OrgPlaatVersie[]> {
  return apiGet<OrgPlaatVersie[]>(`/api/orgplaten/${encodeURIComponent(slug)}/versies`);
}

export function getOrgplaatVersie(slug: string, id: string): Promise<OrgPlaatVersieDetail> {
  return apiGet<OrgPlaatVersieDetail>(`/api/orgplaten/${encodeURIComponent(slug)}/versies/${id}`);
}

/** An eenheid with its place, because names repeat. */
export interface EenheidKeuze {
  id: string;
  naam: string;
  pad: string;
}

export interface OrgPlaatVergelijking {
  slug: string;
  titel: string;
  peildatum: string | null;
  kan_overnemen: boolean;
  /** Why nothing can be taken over from this plate. */
  reden: string | null;
  vakken: {
    node_id: string;
    label: string;
    soort: 'eenheid' | 'svb' | 'los';
    id: string | null;
    naam: string | null;
    pad: string | null;
    /** Chosen by someone; otherwise recognised by name. */
    vast: boolean;
  }[];
  onbekend: { node_id: string; label: string; onder: EenheidKeuze | null; suggesties: EenheidKeuze[]; type_voorstel: string }[];
  vervallen: { node_id: string; label: string; naam: string | null }[];
  /** Eenheden whose place shows once the box around them is known. */
  wacht: number;
  andere_plek: { node_id: string; eenheid: EenheidKeuze; naar: EenheidKeuze; nu: string | null }[];
  andere_naam: { node_id: string; eenheid: EenheidKeuze; op_plaat: string; plaat_is_ouder: boolean }[];
  persoon_elders: {
    node_id: string;
    person_id: string;
    naam: string;
    naar: EenheidKeuze;
    nu: { id: string; pad: string }[];
    /** The placement that ends; null when the new one comes on top. */
    verhuist_van: string | null;
    ingehuurd: boolean;
  }[];
  eenheid_niet_op_plaat: { eenheid: EenheidKeuze; onder: string }[];
  persoon_niet_op_plaat: { person_id: string; naam: string; eenheid: string }[];
}

/** `los` is only a drawing; `geen` forgets the choice. */
export interface VakKoppeling {
  node_id: string;
  soort: 'eenheid' | 'svb' | 'los' | 'geen';
  id?: string;
}

export interface OrgPlaatOvername {
  per: string;
  nieuw?: { node_id: string; naam: string; type: string }[];
  verplaats?: { eenheid_id: string; naar_id: string }[];
  hernoem?: { eenheid_id: string; naam: string }[];
  plaats?: { person_id: string; naar_id: string; ingehuurd: boolean; verhuist_van: string | null }[];
}

export interface OrgPlaatOvernameResultaat {
  gekoppeld: number;
  aangemaakt: number;
  verplaatst: number;
  hernoemd: number;
  geplaatst: number;
  niet_gelukt: { wat: string; waarom: string }[];
}

/** What the boxes of a plate stand for, and where the organisation differs. */
export function getOrgplaatVergelijking(slug: string): Promise<OrgPlaatVergelijking> {
  return apiGet<OrgPlaatVergelijking>(`/api/orgplaten/${encodeURIComponent(slug)}/vergelijking`);
}

export function koppelOrgplaatVakken(slug: string, vakken: VakKoppeling[]): Promise<OrgPlaatVergelijking> {
  return apiPut<OrgPlaatVergelijking>(`/api/orgplaten/${encodeURIComponent(slug)}/vakken`, { vakken });
}

export function neemOrgplaatOver(slug: string, body: OrgPlaatOvername): Promise<OrgPlaatOvernameResultaat> {
  return apiPost<OrgPlaatOvernameResultaat>(`/api/orgplaten/${encodeURIComponent(slug)}/overnemen`, body);
}

/** An eenheid whose people may read the plates, those below it included. */
export interface OrgPlaatToegangEenheid {
  id: string;
  naam: string;
  personen: number;
}

export function getOrgplaatToegang(): Promise<OrgPlaatToegangEenheid[]> {
  return apiGet<OrgPlaatToegangEenheid[]>('/api/orgplaten/toegang/eenheden');
}

export function setOrgplaatToegang(eenheidIds: string[]): Promise<OrgPlaatToegangEenheid[]> {
  return apiPut<OrgPlaatToegangEenheid[]>('/api/orgplaten/toegang/eenheden', { eenheid_ids: eenheidIds });
}
