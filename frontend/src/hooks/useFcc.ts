import { useQuery } from '@tanstack/react-query';
import {
  triggerFccSync,
  getFccSchema,
  getLastFccSync,
} from '@/api/fcc';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { queryKeys } from '@/hooks/queryKeys';

export function useFccSchema(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.fcc.schema(),
    queryFn: () => getFccSchema(),
    // Only for someone with fcc:sync; the backend refuses everyone else.
    enabled,
    retry: false,
    // Cache for 5 minutes — FCC config rarely changes
    staleTime: 5 * 60 * 1000,
    throwOnError: false,
  });
}

export function useTriggerFccSync() {
  return useMutationWithError({
    mutationFn: () => triggerFccSync(),
    errorMessage: 'FCC synchronisatie mislukt',
    invalidateKeys: [
      queryKeys.fcc.syncLogs(),
      queryKeys.fcc.lastSync(),
      queryKeys.fcc.conflicts(),
      ['opdrachten'],
    ],
  });
}

export function useLastFccSync(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.fcc.lastSync(),
    queryFn: () => getLastFccSync(),
    enabled,
    retry: false,
    throwOnError: false,
  });
}
