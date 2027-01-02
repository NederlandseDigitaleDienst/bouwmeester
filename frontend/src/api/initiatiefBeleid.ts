import { apiDelete, apiGet, apiPost, apiPut } from './client';
import type { NodeType } from '@/types';

/** Mirrors `schema/initiatief_beleid.py`. */
export interface OnderwerpKort {
  id: string;
  titel: string;
  node_type: NodeType;
}

export interface InitiatiefOnderwerp extends OnderwerpKort {
  /** Where it leads to, over the connections in Beleid. */
  doelen: OnderwerpKort[];
}

/** Why a Kamerstuk is for an initiatief. */
export interface Waarom {
  past_bij: OnderwerpKort[];
  termen: string[];
}

export interface Stuk extends Waarom {
  id: string;
  type: string;
  titel: string;
  datum: string | null;
  node_id: string | null;
}

export interface Stukken {
  stukken: Stuk[];
  totaal: number;
  /** Left out because they only mention a search term. */
  terloops: number;
}

export interface StukVoorInitiatief extends Waarom {
  initiatief_id: string;
  naam: string;
}

const van = (initiatiefId: string) => `/api/initiatieven/${initiatiefId}`;

export const getOnderwerpen = (initiatiefId: string) => apiGet<InitiatiefOnderwerp[]>(`${van(initiatiefId)}/onderwerpen`);

export const linkOnderwerp = (initiatiefId: string, nodeId: string) =>
  apiPost<InitiatiefOnderwerp[]>(`${van(initiatiefId)}/onderwerpen`, { node_id: nodeId });

export const unlinkOnderwerp = (initiatiefId: string, nodeId: string) =>
  apiDelete(`${van(initiatiefId)}/onderwerpen/${nodeId}`);

export const getStukken = (initiatiefId: string, terloops = false) =>
  apiGet<Stukken>(`${van(initiatiefId)}/stukken`, terloops ? { terloops: 'true', limit: '500' } : undefined);

/** Dit stuk hoort niet bij dit initiatief, of toch wel. */
export const zetStukWeg = (initiatiefId: string, stukId: string, weg: boolean) => {
  const pad = `${van(initiatiefId)}/stukken/${stukId}/weg`;
  return weg ? apiPut<void>(pad, {}) : apiDelete(pad);
};

export const getKeten = (nodeId: string) => apiGet<OnderwerpKort[]>(`/api/nodes/${nodeId}/keten`);

export const getStukkenOver = (nodeId: string) => apiGet<Stukken>(`/api/nodes/${nodeId}/stukken`);

export const getVoorWie = (stukId: string) =>
  apiGet<StukVoorInitiatief[]>(`/api/parlementair/imports/${stukId}/initiatieven`);
