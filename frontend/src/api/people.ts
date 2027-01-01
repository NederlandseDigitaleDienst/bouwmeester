import { apiGet, apiPost, apiPut, apiDelete } from './client';
import type { Person, PersonCreate, PersonUpdate, PersonCreateResult, PersonSummaryResponse, PersonOrganisatie, PersonEmail, PersonPhone, ApiKeyResponse, PlaatsingData, Plaatsing } from '@/types';

export async function getPeople(): Promise<Person[]> {
  return apiGet<Person[]>('/api/people', { limit: '1000' });
}

/** Where everyone works now and who employs them, to read beside `getPeople`. */
export const getPlaatsingen = () => apiGet<Plaatsing[]>('/api/people/plaatsingen');

export async function getPerson(id: string): Promise<Person> {
  return apiGet<Person>(`/api/people/${id}`);
}

export interface EmailOrganisatieMatch {
  matched: boolean;
  domein: string | null;
  organisatie_eenheid_id?: string;
  organisatie_naam?: string;
}

export async function matchEmailOrganisatie(email: string): Promise<EmailOrganisatieMatch> {
  return apiGet<EmailOrganisatieMatch>('/api/people/match-email-organisatie', { email });
}

export async function createPerson(
  data: PersonCreate,
  force = false,
): Promise<PersonCreateResult> {
  const params = force ? '?force=true' : '';
  return apiPost<PersonCreateResult>(`/api/people${params}`, data);
}

export async function updatePerson(id: string, data: PersonUpdate): Promise<Person> {
  return apiPut<Person>(`/api/people/${id}`, data);
}

export async function getPersonSummary(id: string): Promise<PersonSummaryResponse> {
  return apiGet<PersonSummaryResponse>(`/api/people/${id}/summary`);
}

// Org placements
export async function getPersonOrganisaties(
  personId: string,
  actief = true,
): Promise<PersonOrganisatie[]> {
  return apiGet<PersonOrganisatie[]>(
    `/api/people/${personId}/organisaties?actief=${actief}`,
  );
}

export async function addPersonOrganisatie(
  personId: string,
  data: Partial<PlaatsingData> & { organisatie_eenheid_id: string; start_datum: string },
): Promise<PersonOrganisatie> {
  return apiPost<PersonOrganisatie>(`/api/people/${personId}/organisaties`, data);
}

export async function updatePersonOrganisatie(
  personId: string,
  placementId: string,
  data: Partial<PlaatsingData>,
): Promise<PersonOrganisatie> {
  return apiPut<PersonOrganisatie>(
    `/api/people/${personId}/organisaties/${placementId}`,
    data,
  );
}

export async function removePersonOrganisatie(
  personId: string,
  placementId: string,
): Promise<void> {
  return apiDelete(`/api/people/${personId}/organisaties/${placementId}`);
}

export async function rotateApiKey(personId: string): Promise<ApiKeyResponse> {
  return apiPost<ApiKeyResponse>(`/api/people/${personId}/rotate-api-key`);
}

export async function searchPeople(q: string, limit = 10): Promise<Person[]> {
  return apiGet<Person[]>('/api/people/search', { q, limit: String(limit) });
}

export async function getExpertiseValues(): Promise<string[]> {
  return apiGet<string[]>('/api/people/expertise-values');
}

// Emails
export async function addPersonEmail(
  personId: string,
  data: { email: string; is_default?: boolean },
): Promise<PersonEmail> {
  return apiPost<PersonEmail>(`/api/people/${personId}/emails`, data);
}

export async function removePersonEmail(personId: string, emailId: string): Promise<void> {
  return apiDelete(`/api/people/${personId}/emails/${emailId}`);
}

export async function setDefaultEmail(personId: string, emailId: string): Promise<PersonEmail> {
  return apiPost<PersonEmail>(`/api/people/${personId}/emails/${emailId}/set-default`, {});
}

// Phones
export async function addPersonPhone(
  personId: string,
  data: { phone_number: string; label: string; is_default?: boolean },
): Promise<PersonPhone> {
  return apiPost<PersonPhone>(`/api/people/${personId}/phones`, data);
}

export async function removePersonPhone(personId: string, phoneId: string): Promise<void> {
  return apiDelete(`/api/people/${personId}/phones/${phoneId}`);
}

export async function setDefaultPhone(personId: string, phoneId: string): Promise<PersonPhone> {
  return apiPost<PersonPhone>(`/api/people/${personId}/phones/${phoneId}/set-default`, {});
}

// Duplicate check (same algorithm as backend create-person guard)
export interface DuplicateCheckHit {
  id: string;
  naam: string;
  email?: string | null;
  functie?: string | null;
}

export async function checkDuplicates(naam: string): Promise<DuplicateCheckHit[]> {
  return apiGet<DuplicateCheckHit[]>('/api/people/check-duplicates', { naam });
}

// Merge
export async function mergePersons(sourceIds: string[], targetId: string): Promise<Person> {
  return apiPost<Person>('/api/people/merge', { source_ids: sourceIds, target_id: targetId });
}
