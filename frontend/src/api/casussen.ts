import { apiGet, apiPost, apiPut, apiDelete } from './client';
import type {
  BacklogIssue,
  BacklogResponse,
  Casus,
  CasusAfwijzing,
  CasusDetail,
  CasusKoelkast,
  CasusPubliek,
  CasusStart,
  CasusTeamlid,
  CasusUpdate,
} from '@/types';

export async function getCasussen(initiatiefId?: string): Promise<Casus[]> {
  return apiGet<Casus[]>('/api/casussen', initiatiefId ? { initiatief_id: initiatiefId } : undefined);
}

export async function getCasus(id: string): Promise<CasusDetail> {
  return apiGet<CasusDetail>(`/api/casussen/${id}`);
}

export async function startCasus(data: CasusStart): Promise<CasusDetail> {
  return apiPost<CasusDetail>('/api/casussen', data);
}

export async function updateCasus(id: string, data: CasusUpdate): Promise<CasusDetail> {
  return apiPut<CasusDetail>(`/api/casussen/${id}`, data);
}

/** In de koelkast zetten, of de reden en datum bijwerken. De fase blijft staan. */
export async function zetInKoelkast(id: string, data: CasusKoelkast): Promise<CasusDetail> {
  return apiPut<CasusDetail>(`/api/casussen/${id}/koelkast`, data);
}

/** Uit de koelkast: de casus gaat verder in zijn fase. */
export async function haalUitKoelkast(id: string): Promise<CasusDetail> {
  return apiDelete<CasusDetail>(`/api/casussen/${id}/koelkast`);
}

/** Afwijzen, of bijwerken waarom en wiens keuze. De casus blijft bewaard. */
export async function wijsCasusAf(id: string, data: CasusAfwijzing): Promise<CasusDetail> {
  return apiPut<CasusDetail>(`/api/casussen/${id}/afgewezen`, data);
}

/** Heropenen: de casus gaat verder in zijn fase. */
export async function heropenCasus(id: string): Promise<CasusDetail> {
  return apiDelete<CasusDetail>(`/api/casussen/${id}/afgewezen`);
}

export async function addCasusTeamlid(
  casusId: string,
  personId: string,
  rol: 'trekker' | 'teamlid',
): Promise<CasusTeamlid> {
  return apiPost<CasusTeamlid>(`/api/casussen/${casusId}/team`, { person_id: personId, rol });
}

export async function removeCasusTeamlid(casusId: string, rpId: string): Promise<void> {
  return apiDelete(`/api/casussen/${casusId}/team/${rpId}`);
}

/** Alle issues van alle casussen van een initiatief, met hun taken, plus de losse taken. */
export async function getBacklog(initiatiefId: string): Promise<BacklogResponse> {
  return apiGet<BacklogResponse>('/api/casussen/backlog', { initiatief_id: initiatiefId });
}

/** De open onderzoeksvragen op je eigen naam. `devPersonId` telt alleen zonder inlog. */
export async function getVragenOpNaam(devPersonId?: string): Promise<BacklogIssue[]> {
  return apiGet<BacklogIssue[]>('/api/casussen/vragen-op-naam', devPersonId ? { person_id: devPersonId } : undefined);
}

/** Geef een afgeronde casus vrij voor buiten, of pas de tekst aan. */
export async function publishCasus(id: string, data: CasusPubliek): Promise<CasusDetail> {
  return apiPut<CasusDetail>(`/api/casussen/${id}/publiek`, data);
}

/** Trek een vrijgegeven casus in; de tekst blijft bewaard. */
export async function unpublishCasus(id: string): Promise<CasusDetail> {
  return apiDelete<CasusDetail>(`/api/casussen/${id}/publiek`);
}
