import { useQuery } from '@tanstack/react-query';
import {
  getPeople,
  getPerson,
  getPlaatsingen,
  createPerson,
  updatePerson,
  getPersonSummary,
  getPersonOrganisaties,
  addPersonOrganisatie,
  updatePersonOrganisatie,
  removePersonOrganisatie,
  searchPeople,
  getExpertiseValues,
  rotateApiKey,
  addPersonEmail,
  removePersonEmail,
  setDefaultEmail,
  addPersonPhone,
  removePersonPhone,
  setDefaultPhone,
  mergePersons,
} from '@/api/people';
import { useDebounce } from '@/hooks/useDebounce';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { queryKeys } from '@/hooks/queryKeys';
import type { PersonCreate, PersonUpdate, PlaatsingData } from '@/types';

export function usePeople(options?: { refetchInterval?: number; enabled?: boolean }) {
  return useQuery({
    queryKey: queryKeys.people.all,
    queryFn: getPeople,
    refetchInterval: options?.refetchInterval,
    enabled: options?.enabled,
  });
}

/** Where everyone works now and who employs them. */
export function usePlaatsingen(enabled = true) {
  return useQuery({ queryKey: queryKeys.people.plaatsingen, queryFn: getPlaatsingen, enabled });
}

export function usePerson(id: string | null) {
  return useQuery({
    queryKey: queryKeys.people.detail(id),
    queryFn: () => getPerson(id!),
    enabled: !!id,
  });
}

export function useCreatePerson() {
  return useMutationWithError({
    mutationFn: ({ force, ...data }: PersonCreate & { force?: boolean }) =>
      createPerson(data, force),
    errorMessage: 'Persoon aanmaken is niet gelukt',
    invalidateKeys: [
      queryKeys.people.all,
      queryKeys.organisatie.all,
      queryKeys.people.expertiseValues,
    ],
  });
}

export function usePersonSummary(id: string | null) {
  return useQuery({
    queryKey: queryKeys.people.summary(id),
    queryFn: () => getPersonSummary(id!),
    enabled: !!id,
  });
}

export function useUpdatePerson() {
  return useMutationWithError({
    mutationFn: ({ id, data }: { id: string; data: PersonUpdate }) =>
      updatePerson(id, data),
    errorMessage: 'Persoon bijwerken is niet gelukt',
    invalidateKeys: [
      queryKeys.people.all,
      queryKeys.organisatie.all,
      queryKeys.people.expertiseValues,
    ],
  });
}

// Org placement hooks

export function usePersonOrganisaties(personId: string | null, actief = true) {
  return useQuery({
    queryKey: queryKeys.people.organisaties(personId, actief),
    queryFn: () => getPersonOrganisaties(personId!, actief),
    enabled: !!personId,
  });
}

export function useAddPersonOrganisatie() {
  return useMutationWithError({
    mutationFn: ({
      personId,
      data,
    }: {
      personId: string;
      data: Partial<PlaatsingData> & { organisatie_eenheid_id: string; start_datum: string };
    }) => addPersonOrganisatie(personId, data),
    errorMessage: 'Plaatsing toevoegen is niet gelukt',
    invalidateKeys: [queryKeys.people.all, queryKeys.organisatie.all],
  });
}

export function useUpdatePersonOrganisatie() {
  return useMutationWithError({
    mutationFn: ({
      personId,
      placementId,
      data,
    }: {
      personId: string;
      placementId: string;
      data: Partial<PlaatsingData>;
    }) => updatePersonOrganisatie(personId, placementId, data),
    errorMessage: 'Plaatsing bijwerken is niet gelukt',
    invalidateKeys: [queryKeys.people.all, queryKeys.organisatie.all],
  });
}

export function useRemovePersonOrganisatie() {
  return useMutationWithError({
    mutationFn: ({
      personId,
      placementId,
    }: {
      personId: string;
      placementId: string;
    }) => removePersonOrganisatie(personId, placementId),
    errorMessage: 'Plaatsing verwijderen is niet gelukt',
    invalidateKeys: [queryKeys.people.all, queryKeys.organisatie.all],
  });
}

export function useSearchPeople(query: string) {
  const debouncedQuery = useDebounce(query, 300);
  return useQuery({
    queryKey: queryKeys.people.search(debouncedQuery),
    queryFn: () => searchPeople(debouncedQuery),
    enabled: debouncedQuery.length >= 2,
  });
}

export function useExpertiseValues() {
  return useQuery({
    queryKey: queryKeys.people.expertiseValues,
    queryFn: getExpertiseValues,
    staleTime: 5 * 60_000,
  });
}

// API key hooks

export function useRotateApiKey() {
  return useMutationWithError({
    mutationFn: (personId: string) => rotateApiKey(personId),
    errorMessage: 'API-sleutel vernieuwen is niet gelukt',
    invalidateKeys: [queryKeys.people.all],
  });
}

// Email hooks

export function useAddPersonEmail() {
  return useMutationWithError({
    mutationFn: ({
      personId,
      data,
    }: {
      personId: string;
      data: { email: string; is_default?: boolean };
    }) => addPersonEmail(personId, data),
    errorMessage: 'E-mailadres toevoegen is niet gelukt',
    invalidateKeys: [queryKeys.people.all],
  });
}

export function useRemovePersonEmail() {
  return useMutationWithError({
    mutationFn: ({
      personId,
      emailId,
    }: {
      personId: string;
      emailId: string;
    }) => removePersonEmail(personId, emailId),
    errorMessage: 'E-mailadres verwijderen is niet gelukt',
    invalidateKeys: [queryKeys.people.all],
  });
}

export function useSetDefaultEmail() {
  return useMutationWithError({
    mutationFn: ({
      personId,
      emailId,
    }: {
      personId: string;
      emailId: string;
    }) => setDefaultEmail(personId, emailId),
    errorMessage: 'Standaard e-mailadres instellen is niet gelukt',
    invalidateKeys: [queryKeys.people.all],
  });
}

// Phone hooks

export function useAddPersonPhone() {
  return useMutationWithError({
    mutationFn: ({
      personId,
      data,
    }: {
      personId: string;
      data: { phone_number: string; label: string; is_default?: boolean };
    }) => addPersonPhone(personId, data),
    errorMessage: 'Telefoonnummer toevoegen is niet gelukt',
    invalidateKeys: [queryKeys.people.all],
  });
}

export function useRemovePersonPhone() {
  return useMutationWithError({
    mutationFn: ({
      personId,
      phoneId,
    }: {
      personId: string;
      phoneId: string;
    }) => removePersonPhone(personId, phoneId),
    errorMessage: 'Telefoonnummer verwijderen is niet gelukt',
    invalidateKeys: [queryKeys.people.all],
  });
}

export function useSetDefaultPhone() {
  return useMutationWithError({
    mutationFn: ({
      personId,
      phoneId,
    }: {
      personId: string;
      phoneId: string;
    }) => setDefaultPhone(personId, phoneId),
    errorMessage: 'Standaard telefoonnummer instellen is niet gelukt',
    invalidateKeys: [queryKeys.people.all],
  });
}

// Merge

export function useMergePersons() {
  return useMutationWithError({
    mutationFn: ({ sourceIds, targetId }: { sourceIds: string[]; targetId: string }) =>
      mergePersons(sourceIds, targetId),
    errorMessage: 'Personen samenvoegen is niet gelukt',
    invalidateKeys: [queryKeys.people.all, queryKeys.organisatie.all],
  });
}
