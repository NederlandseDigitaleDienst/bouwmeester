import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { useToast } from '@/contexts/ToastContext';
import { errorDetail } from '@/api/client';
import { applyOptimistic, type OptimisticChange } from '@/utils/optimistic';

interface MutationWithErrorOptions<TData, TVariables> {
  mutationFn: (variables: TVariables) => Promise<TData>;
  errorMessage: string;
  /** To see elsewhere, with `useIsMutating`, that it is still running. */
  mutationKey?: QueryKey;
  invalidateKeys?: QueryKey[];
  /** More to fetch again, for what depends on the row itself. */
  alsoInvalidate?: (data: TData, variables: TVariables) => QueryKey[];
  onSuccess?: (data: TData, variables: TVariables) => void;
  /**
   * The change to show at once, while the server still has to confirm it. When
   * it refuses, the old value comes back together with the error.
   */
  optimistic?: (variables: TVariables, queryClient: QueryClient) => OptimisticChange;
}

/**
 * Wrapper around useMutation that provides consistent error logging,
 * toast notifications, and query invalidation.
 */
export function useMutationWithError<TData = unknown, TVariables = void>({
  mutationFn,
  errorMessage,
  mutationKey,
  invalidateKeys = [],
  alsoInvalidate,
  onSuccess: extraOnSuccess,
  optimistic,
}: MutationWithErrorOptions<TData, TVariables>) {
  const queryClient = useQueryClient();
  const { showError } = useToast();

  return useMutation({
    mutationKey,
    mutationFn,
    onMutate: (variables) => (optimistic ? applyOptimistic(queryClient, optimistic(variables, queryClient)) : undefined),
    onError: (error: Error, _variables, shown) => {
      shown?.undo();
      shown?.settle([]);
      console.error(`${errorMessage}:`, error);
      const detail = errorDetail(error);
      showError(detail ? `${errorMessage}: ${detail}` : errorMessage);
    },
    onSuccess: (data, variables, shown) => {
      const keys = [...invalidateKeys, ...(alsoInvalidate?.(data, variables) ?? [])];
      if (shown) shown.settle(keys);
      else keys.forEach((queryKey) => void queryClient.invalidateQueries({ queryKey }));
      extraOnSuccess?.(data, variables);
    },
  });
}
