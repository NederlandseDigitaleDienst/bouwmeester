import { apiGet, apiPost, apiPut, apiDelete } from './client';
import type {
  OrganisatieEenheid,
  OrganisatieEenheidCreate,
  OrganisatieEenheidUpdate,
  OrganisatieEenheidTreeNode,
  OrganisatieEenheidPersonenGroup,
  Person,
  PersonElders,
  MijnOrganisatie,
} from '@/types';

export async function getOrganisatieTree(
  includeHistorisch = false,
): Promise<OrganisatieEenheidTreeNode[]> {
  return apiGet<OrganisatieEenheidTreeNode[]>('/api/organisatie', {
    format: 'tree',
    ...(includeHistorisch ? { include_historisch: 'true' } : {}),
  });
}

export async function getOrganisatieFlat(): Promise<OrganisatieEenheid[]> {
  return apiGet<OrganisatieEenheid[]>('/api/organisatie');
}

// Aparte functie i.p.v. een optionele param op getOrganisatieFlat: die
// wordt vaak direct als React Query queryFn doorgegeven, en een leading
// boolean-param botst dan met de QueryFunctionContext die RQ injecteert.
export async function getOrganisatieFlatMetHistorisch(): Promise<
  OrganisatieEenheid[]
> {
  return apiGet<OrganisatieEenheid[]>('/api/organisatie', {
    include_historisch: 'true',
  });
}

export async function getOrganisatieEenheid(id: string): Promise<OrganisatieEenheid> {
  return apiGet<OrganisatieEenheid>(`/api/organisatie/${id}`);
}

export async function createOrganisatieEenheid(
  data: OrganisatieEenheidCreate,
): Promise<OrganisatieEenheid> {
  return apiPost<OrganisatieEenheid>('/api/organisatie', data);
}

export async function updateOrganisatieEenheid(
  id: string,
  data: OrganisatieEenheidUpdate,
): Promise<OrganisatieEenheid> {
  return apiPut<OrganisatieEenheid>(`/api/organisatie/${id}`, data);
}

export async function deleteOrganisatieEenheid(id: string): Promise<void> {
  return apiDelete(`/api/organisatie/${id}`);
}

export async function getMijnOrganisaties(): Promise<MijnOrganisatie[]> {
  return apiGet<MijnOrganisatie[]>('/api/organisatie/mijn');
}

export async function getOrganisatieElders(id: string): Promise<PersonElders[]> {
  return apiGet<PersonElders[]>(`/api/organisatie/${id}/elders`);
}

/** Only what can employ people: no directie, team or other part of an organisation. */
export async function searchWerkgevers(q: string, limit = 10): Promise<OrganisatieEenheid[]> {
  return apiGet<OrganisatieEenheid[]>('/api/organisatie/search', { q, limit: String(limit), werkgevers: true });
}

export async function getOrganisatiePersonen(id: string): Promise<Person[]> {
  return apiGet<Person[]>(`/api/organisatie/${id}/personen`);
}

export async function getOrganisatiePersonenRecursive(id: string): Promise<OrganisatieEenheidPersonenGroup> {
  return apiGet<OrganisatieEenheidPersonenGroup>(`/api/organisatie/${id}/personen`, { recursive: true });
}

export async function getManagedEenheden(personId: string): Promise<OrganisatieEenheid[]> {
  return apiGet<OrganisatieEenheid[]>(`/api/organisatie/managed-by/${personId}`);
}
