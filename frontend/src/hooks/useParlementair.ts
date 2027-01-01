import { infiniteQueryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import {
  ITEMS_PER_PAGE,
  getParlementairItem,
  getParlementairItems,
  triggerParlementairImport,
  reprocessParlementairItems,
  pickUpParlementairItem,
  rejectParlementairItem,
  reopenParlementairItem,
  completeParlementairReview,
  updateSuggestedEdge,
  approveSuggestedEdge,
  rejectSuggestedEdge,
  resetSuggestedEdge,
} from '@/api/parlementair';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { queryKeys } from '@/hooks/queryKeys';
import type { ParlementairItemFilters, CompleteReviewData, ReprocessResult } from '@/types';

/** The kamerstukken that match, a page at a time. */
export const parlementairItemsQuery = (filters?: ParlementairItemFilters) =>
  infiniteQueryOptions({
    queryKey: queryKeys.parlementair.list(filters),
    queryFn: ({ pageParam }) => getParlementairItems(filters, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.length < ITEMS_PER_PAGE ? undefined : pages.length * ITEMS_PER_PAGE,
  });

export function useParlementairItems(filters?: ParlementairItemFilters, enabled = true) {
  return useInfiniteQuery({ ...parlementairItemsQuery(filters), enabled });
}

/** One kamerstuk, for a link to an item that is not in the list. */
export function useParlementairItem(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.parlementair.detail(id),
    queryFn: () => getParlementairItem(id!),
    enabled: !!id,
  });
}

const PARLEMENTAIR_INVALIDATE_KEYS = [queryKeys.parlementair.all, queryKeys.parlementair.reviewQueue()];
/** A verdict on a proposed relation adds or removes an edge, in the graph and with the nodes it joins. */
const RELATIE_INVALIDATE_KEYS = [
  ...PARLEMENTAIR_INVALIDATE_KEYS,
  queryKeys.edges.all,
  queryKeys.graph.all,
  queryKeys.nodes.details(),
  queryKeys.nodes.lists(),
];

export function useTriggerParlementairImport() {
  return useMutationWithError({
    mutationFn: () => triggerParlementairImport(),
    errorMessage: 'Kamerstukken importeren is niet gelukt',
    invalidateKeys: PARLEMENTAIR_INVALIDATE_KEYS,
  });
}

export function useReprocessParlementairItems() {
  return useMutationWithError<ReprocessResult, string>({
    mutationFn: (itemType: string) => reprocessParlementairItems(itemType),
    errorMessage: 'Kamerstukken opnieuw verwerken is niet gelukt',
    invalidateKeys: PARLEMENTAIR_INVALIDATE_KEYS,
  });
}

export function usePickUpParlementairItem() {
  return useMutationWithError({
    mutationFn: ({ id, personId }: { id: string; personId: string }) => pickUpParlementairItem(id, personId),
    errorMessage: 'Kamerstuk oppakken is niet gelukt',
    invalidateKeys: [...PARLEMENTAIR_INVALIDATE_KEYS, queryKeys.tasks.all, queryKeys.nodes.lists()],
  });
}

export function useRejectParlementairItem() {
  return useMutationWithError({
    mutationFn: (id: string) => rejectParlementairItem(id),
    errorMessage: 'Kamerstuk afwijzen is niet gelukt',
    // The task to review it is done with that.
    invalidateKeys: [...PARLEMENTAIR_INVALIDATE_KEYS, queryKeys.tasks.lists()],
  });
}

export function useReopenParlementairItem() {
  return useMutationWithError({
    mutationFn: (id: string) => reopenParlementairItem(id),
    errorMessage: 'Kamerstuk heropenen is niet gelukt',
    invalidateKeys: [...PARLEMENTAIR_INVALIDATE_KEYS, queryKeys.tasks.lists(), queryKeys.nodes.lists()],
  });
}

export function useCompleteParlementairReview() {
  return useMutationWithError({
    mutationFn: ({ id, data }: { id: string; data: CompleteReviewData }) =>
      completeParlementairReview(id, data),
    errorMessage: 'Beoordeling afronden is niet gelukt',
    invalidateKeys: [...PARLEMENTAIR_INVALIDATE_KEYS, queryKeys.tasks.lists(), queryKeys.nodes.all],
  });
}

export function useUpdateSuggestedEdge() {
  return useMutationWithError({
    mutationFn: ({ id, data }: { id: string; data: { edge_type_id: string } }) =>
      updateSuggestedEdge(id, data),
    errorMessage: 'Verbinding bijwerken is niet gelukt',
    invalidateKeys: PARLEMENTAIR_INVALIDATE_KEYS,
  });
}

export function useApproveSuggestedEdge() {
  return useMutationWithError({
    mutationFn: (id: string) => approveSuggestedEdge(id),
    errorMessage: 'Verbinding goedkeuren is niet gelukt',
    invalidateKeys: RELATIE_INVALIDATE_KEYS,
  });
}

export function useRejectSuggestedEdge() {
  return useMutationWithError({
    mutationFn: (id: string) => rejectSuggestedEdge(id),
    errorMessage: 'Verbinding afwijzen is niet gelukt',
    invalidateKeys: PARLEMENTAIR_INVALIDATE_KEYS,
  });
}

export function useResetSuggestedEdge() {
  return useMutationWithError({
    mutationFn: (id: string) => resetSuggestedEdge(id),
    errorMessage: 'Ongedaan maken is niet gelukt',
    invalidateKeys: RELATIE_INVALIDATE_KEYS,
  });
}
