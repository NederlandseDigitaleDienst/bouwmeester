import { useQuery } from '@tanstack/react-query';
import {
  getCasussen,
  getCasus,
  startCasus,
  updateCasus,
  addCasusTeamlid,
  removeCasusTeamlid,
  getBacklog,
  getVragenOpNaam,
  zetInKoelkast,
  haalUitKoelkast,
  wijsCasusAf,
  heropenCasus,
  publishCasus,
  unpublishCasus,
} from '@/api/casussen';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { queryKeys } from '@/hooks/queryKeys';
import type { CasusAfwijzing, CasusKoelkast, CasusPubliek, CasusStart, CasusUpdate } from '@/types';

export function useCasussen(initiatiefId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.casussen.list(initiatiefId),
    queryFn: () => getCasussen(initiatiefId),
  });
}

/** De sleutel staat onder tasks.list, zodat elke taakmutatie de backlog ververst. */
export function useBacklog(initiatiefId: string | null) {
  return useQuery({
    queryKey: queryKeys.tasks.backlog(initiatiefId),
    queryFn: () => getBacklog(initiatiefId!),
    enabled: !!initiatiefId,
  });
}

/** De open onderzoeksvragen op je eigen naam, uit alle initiatieven. */
export function useVragenOpNaam() {
  const { oidcConfigured } = useAuth();
  const { currentPersonId } = useCurrentPerson();
  return useQuery({
    queryKey: queryKeys.tasks.vragenOpNaam(currentPersonId),
    queryFn: () => getVragenOpNaam(oidcConfigured ? undefined : (currentPersonId ?? undefined)),
    enabled: !!currentPersonId,
  });
}

export function useCasus(id: string | null) {
  return useQuery({
    queryKey: queryKeys.casussen.detail(id),
    queryFn: () => getCasus(id!),
    enabled: !!id,
  });
}

/** Start een casus vanuit een lead. De lead krijgt daarna een casus_id, dus die ververst mee. */
export function useStartCasus() {
  return useMutationWithError({
    mutationFn: (data: CasusStart) => startCasus(data),
    errorMessage: 'Casus starten is niet gelukt',
    invalidateKeys: [queryKeys.casussen.all, queryKeys.leads.all],
  });
}

// Een casus die naar buiten gaat, terugkomt of van fase wisselt, verandert
// ook wat de tab Updates en de publieke pagina tonen.
const BUITEN_KEYS = [['klaar-om-te-delen'], ['initiatief-updates']];
// De kolom van de lead volgt de casus (fase, koelkast, afgewezen), dus het
// leadbord ververst mee.
const STAND_KEYS = [queryKeys.casussen.all, queryKeys.leads.all];

export function useUpdateCasus() {
  return useMutationWithError({
    mutationFn: ({ id, data }: { id: string; data: CasusUpdate }) => updateCasus(id, data),
    optimistic: ({ id, data: { title, fase } }) => ({ id, fields: { title, fase }, within: [queryKeys.casussen.all] }),
    errorMessage: 'Casus bijwerken is niet gelukt',
    invalidateKeys: [...STAND_KEYS, ...BUITEN_KEYS],
  });
}

export function usePublishCasus() {
  return useMutationWithError({
    mutationFn: ({ id, data }: { id: string; data: CasusPubliek }) => publishCasus(id, data),
    errorMessage: 'Casus vrijgeven is niet gelukt',
    invalidateKeys: [queryKeys.casussen.all, ...BUITEN_KEYS],
  });
}

export function useUnpublishCasus() {
  return useMutationWithError({
    mutationFn: ({ id }: { id: string }) => unpublishCasus(id),
    errorMessage: 'Vrijgave van de casus intrekken is niet gelukt',
    invalidateKeys: [queryKeys.casussen.all, ...BUITEN_KEYS],
  });
}

export function useZetInKoelkast() {
  return useMutationWithError({
    mutationFn: ({ id, data }: { id: string; data: CasusKoelkast }) => zetInKoelkast(id, data),
    errorMessage: 'In de koelkast zetten is niet gelukt',
    invalidateKeys: STAND_KEYS,
  });
}

export function useHaalUitKoelkast() {
  return useMutationWithError({
    mutationFn: (id: string) => haalUitKoelkast(id),
    errorMessage: 'Uit de koelkast halen is niet gelukt',
    invalidateKeys: STAND_KEYS,
  });
}

export function useWijsCasusAf() {
  return useMutationWithError({
    mutationFn: ({ id, data }: { id: string; data: CasusAfwijzing }) => wijsCasusAf(id, data),
    errorMessage: 'Casus afwijzen is niet gelukt',
    invalidateKeys: [...STAND_KEYS, ...BUITEN_KEYS],
  });
}

export function useHeropenCasus() {
  return useMutationWithError({
    mutationFn: (id: string) => heropenCasus(id),
    errorMessage: 'Casus heropenen is niet gelukt',
    invalidateKeys: STAND_KEYS,
  });
}

export function useAddCasusTeamlid() {
  return useMutationWithError({
    mutationFn: ({
      casusId,
      personId,
      rol,
    }: {
      casusId: string;
      personId: string;
      rol: 'trekker' | 'teamlid';
    }) => addCasusTeamlid(casusId, personId, rol),
    errorMessage: 'Teamlid toevoegen is niet gelukt',
    invalidateKeys: [queryKeys.casussen.all],
  });
}

export function useRemoveCasusTeamlid() {
  return useMutationWithError({
    mutationFn: ({ casusId, rpId }: { casusId: string; rpId: string }) =>
      removeCasusTeamlid(casusId, rpId),
    errorMessage: 'Teamlid verwijderen is niet gelukt',
    invalidateKeys: [queryKeys.casussen.all],
  });
}
