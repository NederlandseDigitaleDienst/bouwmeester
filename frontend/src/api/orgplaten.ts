import { apiGet, apiPost } from '@/api/client';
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
