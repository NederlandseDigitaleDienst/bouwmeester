import { useQuery } from '@tanstack/react-query';
import {
  triggerFccSync,
  getLastFccSync,
  getFccBegrotingsjaar,
  confirmFccBegrotingsjaar,
  getFccAansluiting,
  resolveFccConflict,
} from '@/api/fcc';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { queryKeys } from '@/hooks/queryKeys';

export function useTriggerFccSync() {
  return useMutationWithError({
    mutationFn: () => triggerFccSync(),
    errorMessage: 'Gegevens ophalen uit FCC is niet gelukt',
    invalidateKeys: [
      ['fcc'],
      ['opdrachten'],
      ['financieel'],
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

/** Which year the FCC amounts are about, and whether that waits for someone. */
export function useFccBegrotingsjaar() {
  return useQuery({
    queryKey: queryKeys.fcc.begrotingsjaar(),
    queryFn: getFccBegrotingsjaar,
    retry: false,
    throwOnError: false,
  });
}

export function useFccAansluiting(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.fcc.aansluiting(),
    queryFn: getFccAansluiting,
    enabled,
    retry: false,
    throwOnError: false,
    // It compares with FCC as it is now, so never an earlier answer.
    staleTime: 0,
    gcTime: 0,
  });
}

export function useConfirmFccJaar(onSuccess?: () => void) {
  return useMutationWithError({
    mutationFn: (jaar: number) => confirmFccBegrotingsjaar(jaar),
    errorMessage: 'Bedragen overnemen is niet gelukt',
    invalidateKeys: [['fcc'], ['opdrachten'], ['financieel']],
    onSuccess,
  });
}

export function useResolveFccConflict() {
  return useMutationWithError({
    mutationFn: ({ id, resolution }: { id: string; resolution: 'use_ours' | 'use_theirs' }) =>
      resolveFccConflict(id, resolution),
    errorMessage: 'Je keuze opslaan is niet gelukt',
    invalidateKeys: [['fcc'], ['opdrachten'], ['financieel']],
  });
}
