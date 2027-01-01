import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  getOrganisatieTree,
  getOrganisatieFlat,
  getOrganisatieEenheid,
  createOrganisatieEenheid,
  updateOrganisatieEenheid,
  deleteOrganisatieEenheid,
  getOrganisatiePersonen,
  getOrganisatiePersonenRecursive,
  getManagedEenheden,
  getOrganisatieElders,
  searchWerkgevers,
} from '@/api/organisatie';
import { useDebounce } from '@/hooks/useDebounce';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { queryKeys } from '@/hooks/queryKeys';
import type { OrganisatieEenheidCreate, OrganisatieEenheidUpdate } from '@/types';

export function useOrganisatieTree(includeHistorisch = false) {
  return useQuery({
    queryKey: [...queryKeys.organisatie.tree(), { includeHistorisch }],
    queryFn: () => getOrganisatieTree(includeHistorisch),
  });
}

export function useOrganisatieFlat() {
  return useQuery({
    queryKey: queryKeys.organisatie.flat(),
    queryFn: getOrganisatieFlat,
  });
}

export function useOrganisatieEenheid(id: string | null) {
  return useQuery({
    queryKey: queryKeys.organisatie.detail(id),
    queryFn: () => getOrganisatieEenheid(id!),
    enabled: !!id,
  });
}

export function useOrganisatiePersonen(id: string | null) {
  return useQuery({
    queryKey: queryKeys.organisatie.personen(id),
    queryFn: () => getOrganisatiePersonen(id!),
    enabled: !!id,
  });
}

export function useOrganisatiePersonenRecursive(id: string | null) {
  return useQuery({
    queryKey: queryKeys.organisatie.personenRecursive(id),
    queryFn: () => getOrganisatiePersonenRecursive(id!),
    enabled: !!id,
  });
}

/** Who is employed by this eenheid, or one below it, and works somewhere else. */
export function useOrganisatieElders(id: string | null) {
  return useQuery({
    queryKey: queryKeys.organisatie.elders(id),
    queryFn: () => getOrganisatieElders(id!),
    enabled: !!id,
  });
}

export function useSearchWerkgevers(query: string) {
  const q = useDebounce(query.trim(), 300);
  return useQuery({
    queryKey: queryKeys.organisatie.search(q),
    queryFn: () => searchWerkgevers(q),
    enabled: q.length >= 2,
    placeholderData: keepPreviousData,
  });
}

export function useCreateOrganisatieEenheid() {
  return useMutationWithError({
    mutationFn: (data: OrganisatieEenheidCreate) => createOrganisatieEenheid(data),
    errorMessage: 'Eenheid aanmaken is niet gelukt',
    invalidateKeys: [queryKeys.organisatie.all],
  });
}

export function useUpdateOrganisatieEenheid() {
  return useMutationWithError({
    mutationFn: ({ id, data }: { id: string; data: OrganisatieEenheidUpdate }) =>
      updateOrganisatieEenheid(id, data),
    errorMessage: 'Eenheid bijwerken is niet gelukt',
    invalidateKeys: [queryKeys.organisatie.all],
  });
}

export function useDeleteOrganisatieEenheid() {
  return useMutationWithError({
    mutationFn: (id: string) => deleteOrganisatieEenheid(id),
    errorMessage: 'Eenheid verwijderen is niet gelukt',
    invalidateKeys: [queryKeys.organisatie.all],
  });
}

export function useManagedEenheden(personId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.organisatie.managedBy(personId),
    queryFn: () => getManagedEenheden(personId!),
    enabled: !!personId,
  });
}
