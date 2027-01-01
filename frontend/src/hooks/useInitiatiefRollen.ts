import { useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
  createRol,
  deleteRol,
  getCirkel,
  getPersoonWerk,
  getRollen,
  importRollen,
  maakRaakvlak,
  updateCirkel,
  updateRol,
  verwijderInteresse,
  verwijderRaakvlak,
  zetInteresse,
  zetPersoonFocus,
} from '@/api/initiatiefRollen';
import { queryKeys } from '@/hooks/queryKeys';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import type { InitiatiefRolInput } from '@/types';

// Het id komt uit de URL en gaat in een API-pad.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Een rol wijzigen verandert ook het werk per persoon en de cirkel.
const KEYS = [queryKeys.initiatiefRollen.all];

export function useInitiatiefRollen(initiatiefId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.initiatiefRollen.list(initiatiefId),
    queryFn: () => getRollen(initiatiefId),
    enabled,
  });
}

export function useInitiatiefCirkel(initiatiefId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.initiatiefRollen.cirkel(initiatiefId),
    queryFn: () => getCirkel(initiatiefId),
    enabled,
  });
}

/**
 * Het werk van een persoon verzamelt leads, casussen, vragen en taken. Die
 * wijzig je vanaf dit scherm in hun eigen venster, dus na elke gelukte
 * wijziging in de app haalt het scherm zijn lijst opnieuw op.
 */
export function usePersoonWerk(initiatiefId: string, personId: string | null) {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      queryClient.getMutationCache().subscribe((event) => {
        if (event.type === 'updated' && event.action.type === 'success') {
          void queryClient.invalidateQueries({
            queryKey: queryKeys.initiatiefRollen.werk(initiatiefId, personId ?? ''),
          });
        }
      }),
    [queryClient, initiatiefId, personId],
  );
  return useQuery({
    queryKey: queryKeys.initiatiefRollen.werk(initiatiefId, personId ?? ''),
    queryFn: () => getPersoonWerk(initiatiefId, personId!),
    enabled: !!personId && UUID_RE.test(personId),
    staleTime: 0,
  });
}

export function useCreateRol() {
  return useMutationWithError({
    mutationFn: ({ initiatiefId, data }: { initiatiefId: string; data: InitiatiefRolInput & { naam: string } }) =>
      createRol(initiatiefId, data),
    errorMessage: 'Rol toevoegen is niet gelukt',
    invalidateKeys: KEYS,
  });
}

export function useUpdateRol() {
  return useMutationWithError({
    mutationFn: ({ initiatiefId, rolId, data }: { initiatiefId: string; rolId: string; data: InitiatiefRolInput }) =>
      updateRol(initiatiefId, rolId, data),
    errorMessage: 'Rol bijwerken is niet gelukt',
    invalidateKeys: KEYS,
  });
}

export function useDeleteRol() {
  return useMutationWithError({
    mutationFn: ({ initiatiefId, rolId }: { initiatiefId: string; rolId: string }) => deleteRol(initiatiefId, rolId),
    errorMessage: 'Rol verwijderen is niet gelukt',
    invalidateKeys: KEYS,
  });
}

export function useZetInteresse() {
  return useMutationWithError({
    mutationFn: ({
      initiatiefId,
      rolId,
      personId,
      invulling,
    }: {
      initiatiefId: string;
      rolId: string;
      personId: string;
      invulling: string | null;
    }) => zetInteresse(initiatiefId, rolId, personId, invulling),
    errorMessage: 'Interesse vastleggen is niet gelukt',
    invalidateKeys: KEYS,
  });
}

export function useVerwijderInteresse() {
  return useMutationWithError({
    mutationFn: ({ initiatiefId, rolId, personId }: { initiatiefId: string; rolId: string; personId: string }) =>
      verwijderInteresse(initiatiefId, rolId, personId),
    errorMessage: 'Interesse weghalen is niet gelukt',
    invalidateKeys: KEYS,
  });
}

export function useMaakRaakvlak() {
  return useMutationWithError({
    mutationFn: ({
      initiatiefId,
      rolId,
      anderRolId,
      omschrijving,
    }: {
      initiatiefId: string;
      rolId: string;
      anderRolId: string;
      omschrijving: string | null;
    }) => maakRaakvlak(initiatiefId, rolId, anderRolId, omschrijving),
    errorMessage: 'Raakvlak toevoegen is niet gelukt',
    invalidateKeys: KEYS,
  });
}

export function useVerwijderRaakvlak() {
  return useMutationWithError({
    mutationFn: ({ initiatiefId, raakvlakId }: { initiatiefId: string; raakvlakId: string }) =>
      verwijderRaakvlak(initiatiefId, raakvlakId),
    errorMessage: 'Raakvlak weghalen is niet gelukt',
    invalidateKeys: KEYS,
  });
}

export function useUpdateCirkel() {
  return useMutationWithError({
    mutationFn: ({ initiatiefId, data }: { initiatiefId: string; data: { doel?: string | null; focus?: string[] } }) =>
      updateCirkel(initiatiefId, data),
    errorMessage: 'Cirkel bijwerken is niet gelukt',
    invalidateKeys: KEYS,
  });
}

export function useZetPersoonFocus() {
  return useMutationWithError({
    mutationFn: ({ initiatiefId, personId, focus }: { initiatiefId: string; personId: string; focus: string[] }) =>
      zetPersoonFocus(initiatiefId, personId, focus),
    errorMessage: 'Focus opslaan is niet gelukt',
    invalidateKeys: KEYS,
  });
}

export function useImportRollen() {
  return useMutationWithError({
    mutationFn: ({ initiatiefId, data }: { initiatiefId: string; data: unknown }) => importRollen(initiatiefId, data),
    errorMessage: 'Importeren is niet gelukt',
    invalidateKeys: KEYS,
  });
}
