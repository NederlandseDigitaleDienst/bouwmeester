import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';
import {
  getKeten,
  getOnderwerpen,
  getStukken,
  getStukkenOver,
  getVoorWie,
  linkOnderwerp,
  unlinkOnderwerp,
  zetStukWeg,
  type InitiatiefOnderwerp,
} from '@/api/initiatiefBeleid';
import { getAbonnementen } from '@/api/parlementairAbonnementen';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { queryKeys } from '@/hooks/queryKeys';

export const onderwerpenQuery = (id: string) =>
  queryOptions({ queryKey: queryKeys.initiatieven.onderwerpen(id), queryFn: () => getOnderwerpen(id), staleTime: 0 });
export const stukkenQuery = (id: string, terloops = false) =>
  queryOptions({
    queryKey: terloops ? [...queryKeys.initiatieven.stukken(id), 'terloops'] : queryKeys.initiatieven.stukken(id),
    queryFn: () => getStukken(id, terloops),
    staleTime: 60 * 1000,
  });

export const useOnderwerpen = (id: string) => useQuery(onderwerpenQuery(id));
/** With `terloops` also what only mentions a search term; the list stays as it was until that is there. */
export const useStukken = (id: string, terloops: boolean) =>
  useQuery({ ...stukkenQuery(id, terloops), placeholderData: keepPreviousData });

/** The terms that are on. Changing them happens in the settings, so look again each time. */
export const useZoektermen = (id: string) =>
  useQuery({
    queryKey: queryKeys.initiatieven.zoektermen(id),
    queryFn: () => getAbonnementen(id),
    select: (alle) => alle.filter((a) => a.actief).map((a) => a.term),
    staleTime: 0,
  });

/** From problem to goal. Connections change all over the app, so look again at every opening. */
export const useKeten = (nodeId: string) =>
  useQuery({ queryKey: queryKeys.nodes.keten(nodeId), queryFn: () => getKeten(nodeId), staleTime: 0 });

export const useStukkenOver = (nodeId: string, enabled: boolean) =>
  useQuery({ queryKey: queryKeys.nodes.stukken(nodeId), queryFn: () => getStukkenOver(nodeId), enabled });

export const useVoorWie = (stukId: string, enabled: boolean) =>
  useQuery({ queryKey: queryKeys.parlementair.voorWie(stukId), queryFn: () => getVoorWie(stukId), enabled, staleTime: 0 });

export function useLinkOnderwerp(id: string) {
  return useMutationWithError<InitiatiefOnderwerp[], string>({
    mutationFn: (nodeId) => linkOnderwerp(id, nodeId),
    errorMessage: 'Onderwerp toevoegen is niet gelukt',
    invalidateKeys: [queryKeys.initiatieven.onderwerpen(id), queryKeys.initiatieven.stukken(id)],
    alsoInvalidate: (_rows, nodeId) => [queryKeys.koppelingen('nodes', nodeId)],
  });
}

export function useUnlinkOnderwerp(id: string) {
  return useMutationWithError<void, string>({
    mutationFn: (nodeId) => unlinkOnderwerp(id, nodeId),
    errorMessage: 'Onderwerp weghalen is niet gelukt',
    invalidateKeys: [queryKeys.initiatieven.onderwerpen(id), queryKeys.initiatieven.stukken(id)],
    alsoInvalidate: (_none, nodeId) => [queryKeys.koppelingen('nodes', nodeId)],
  });
}

export function useStukWeg(id: string) {
  return useMutationWithError<void, { stukId: string; weg: boolean }>({
    mutationFn: ({ stukId, weg }) => zetStukWeg(id, stukId, weg),
    errorMessage: 'Kamerstuk weghalen is niet gelukt',
    alsoInvalidate: (_none, { stukId }) => [queryKeys.initiatieven.stukken(id), queryKeys.parlementair.voorWie(stukId)],
  });
}
