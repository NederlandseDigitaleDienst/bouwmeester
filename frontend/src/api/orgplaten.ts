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
