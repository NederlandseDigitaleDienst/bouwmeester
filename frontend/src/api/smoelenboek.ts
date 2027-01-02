import type { Werkgever } from '@/types';
import { ApiError, BASE_URL, apiDelete, apiGet, apiPost, apiPut, getCsrfToken } from './client';

export interface Kring {
  id: string;
  naam: string;
  slug: string;
}

export interface MijnSmoelenboek {
  kringen: Kring[];
  toestemmingstekst: string;
  toestemmingsversie: string;
  heeft_foto: boolean;
  foto_versie: string | null;
  toestemming_actueel: boolean;
  alleen_rol_tonen: boolean;
  privacykeuze_at: string | null;
  /** Ask for a photo in the smoelenboek, until someone closes the question. */
  foto_herinnering: boolean;
}

export interface SmoelenboekPersoon {
  id: string;
  naam: string;
  functie: string | null;
  foto_versie: string | null;
  /** Latest first. */
  plaatsingen: { eenheid_id: string; dienstverband: string; in_dienst_bij: Werkgever | null; functietitel: string | null }[];
  samenwerkingsverbanden: { id: string; rol: string | null }[];
}

export interface Smoelenboek {
  kringen: Kring[];
  kring: Kring | null;
  eenheden: { id: string; naam: string; type: string; parent_id: string | null; onderdeel_van?: string | null }[];
  samenwerkingsverbanden: { id: string; naam: string; type: string }[];
  personen: SmoelenboekPersoon[];
}

export interface MijnKring extends Kring {
  eenheid_ids: string[];
  samenwerkingsverband_ids: string[];
}

export interface KringBeheer extends Kring {
  eenheden: { organisatie_eenheid_id: string; naam: string; met_subeenheden: boolean }[];
  samenwerkingsverbanden: { samenwerkingsverband_id: string; naam: string }[];
}

/** URL of a person's photo; the version changes with every upload. */
export function fotoUrl(personId: string, versie: string): string {
  return `${BASE_URL}/api/smoelenboek/fotos/${personId}?v=${encodeURIComponent(versie)}`;
}

export const getMijnSmoelenboek = () => apiGet<MijnSmoelenboek>('/api/smoelenboek/mijn');

/** Consent again for the photo already there, to the text just shown. */
export const putMijnToestemming = (toestemmingsversie: string) =>
  apiPut<MijnSmoelenboek>('/api/smoelenboek/mijn/foto/toestemming', { toestemmingsversie });

export const putPrivacykeuze = (alleen_rol_tonen: boolean) =>
  apiPut<MijnSmoelenboek>('/api/smoelenboek/mijn/keuze', { alleen_rol_tonen });

export async function uploadMijnFoto(file: File, toestemmingsversie: string): Promise<MijnSmoelenboek> {
  const form = new FormData();
  form.append('file', file);
  form.append('toestemming', 'true');
  form.append('toestemmingsversie', toestemmingsversie);
  const response = await fetch(`${BASE_URL}/api/smoelenboek/mijn/foto`, {
    method: 'PUT',
    headers: { 'X-CSRF-Token': getCsrfToken() },
    body: form,
    credentials: 'include',
  });
  if (!response.ok) {
    let body: unknown = await response.text();
    try {
      body = JSON.parse(body as string);
    } catch {
      // keep the text
    }
    throw new ApiError(response.status, response.statusText, body);
  }
  return response.json();
}

export const deleteMijnFoto = () => apiDelete<MijnSmoelenboek>('/api/smoelenboek/mijn/foto');

export const getZichtbareFotos = () =>
  apiGet<{ fotos: Record<string, string> }>('/api/smoelenboek/fotos');

export const getSmoelenboek = (kring?: string) =>
  apiGet<Smoelenboek>('/api/smoelenboek', { kring });

export const getMijnKringen = () => apiGet<MijnKring[]>('/api/kringen/mijn');

export const getKringen = () => apiGet<KringBeheer[]>('/api/kringen');
export const createKring = (naam: string, slug: string) =>
  apiPost<KringBeheer>('/api/kringen', { naam, slug });
export const deleteKring = (id: string) => apiDelete(`/api/kringen/${id}`);
export const addKringEenheid = (id: string, eenheidId: string, metSubeenheden = true) =>
  apiPost<KringBeheer>(`/api/kringen/${id}/eenheden`, {
    organisatie_eenheid_id: eenheidId,
    met_subeenheden: metSubeenheden,
  });
export const removeKringEenheid = (id: string, eenheidId: string) =>
  apiDelete<KringBeheer>(`/api/kringen/${id}/eenheden/${eenheidId}`);
export const addKringSvb = (id: string, svbId: string) =>
  apiPost<KringBeheer>(`/api/kringen/${id}/samenwerkingsverbanden`, {
    samenwerkingsverband_id: svbId,
  });
export const removeKringSvb = (id: string, svbId: string) =>
  apiDelete<KringBeheer>(`/api/kringen/${id}/samenwerkingsverbanden/${svbId}`);

// Mattermost teams and channels per eenheid or samenwerkingsverband.

export type LidmaatschapScope = 'eenheid' | 'samenwerkingsverband';

export interface Lidmaatschap {
  id: string;
  scope_type: LidmaatschapScope;
  scope_id: string;
  team_id: string;
  team_naam: string | null;
  channel_ids: string[];
  kanaal_namen: string[];
  met_subeenheden: boolean;
}

export interface LidmaatschapOpties {
  ingeschakeld: boolean;
  teams: { team_id: string; naam: string; bot_mag_toevoegen: boolean | null }[];
  kanalen: { channel_id: string; naam: string; team_id: string; is_private: boolean }[];
}

export interface SyncResultaat {
  toegevoegd: string[];
  al_lid: string[];
  mislukt: string[];
  reden: string | null;
}

export const getLidmaatschappen = (scope_type: LidmaatschapScope, scope_id: string) =>
  apiGet<Lidmaatschap[]>('/api/mattermost/lidmaatschappen', { scope_type, scope_id });
export const getLidmaatschapOpties = (scope: LidmaatschapScope, scopeId: string) =>
  apiGet<LidmaatschapOpties>('/api/mattermost/lidmaatschappen/opties', { scope_type: scope, scope_id: scopeId });
export const createLidmaatschap = (body: {
  scope_type: LidmaatschapScope;
  scope_id: string;
  team_id: string;
  channel_ids: string[];
  met_subeenheden: boolean;
}) => apiPost<Lidmaatschap>('/api/mattermost/lidmaatschappen', body);
export const deleteLidmaatschap = (id: string) => apiDelete(`/api/mattermost/lidmaatschappen/${id}`);
export const syncMij = () => apiPost<SyncResultaat>('/api/mattermost/lidmaatschappen/sync/mij');
export const syncPersoon = (personId: string) =>
  apiPost<SyncResultaat>(`/api/mattermost/lidmaatschappen/sync/${personId}`);
