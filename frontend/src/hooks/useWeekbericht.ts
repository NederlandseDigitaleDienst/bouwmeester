import { useQuery } from '@tanstack/react-query';
import { apiGet, apiPost, apiPut } from '@/api/client';
import { queryKeys } from '@/hooks/queryKeys';
import { useMutationWithError } from '@/hooks/useMutationWithError';

/** De onderdelen van het weekbericht over leads die iemand wil krijgen. */
export interface WeekberichtKeuze {
  stilstand: boolean;
  acties: boolean;
  zonder_eigenaar: boolean;
}

interface WeekberichtInstelling extends WeekberichtKeuze {
  /** Gaat het al naar iedereen? Dat zet een beheerder aan. */
  actief: boolean;
}

const URL = '/api/mattermost/weekbericht';

export function useWeekbericht() {
  return useQuery({
    queryKey: queryKeys.mattermost.weekbericht(),
    queryFn: () => apiGet<WeekberichtInstelling>(URL),
    retry: false,
  });
}

export function useUpdateWeekbericht() {
  return useMutationWithError({
    mutationFn: (keuze: WeekberichtKeuze) => apiPut<WeekberichtInstelling>(URL, keuze),
    errorMessage: 'Je keuze bewaren is niet gelukt',
    invalidateKeys: [queryKeys.mattermost.weekbericht()],
  });
}

export function useStuurWeekberichtVoorbeeld() {
  return useMutationWithError<unknown, void>({
    mutationFn: () => apiPost(`${URL}/voorbeeld`),
    errorMessage: 'Voorbeeld sturen is niet gelukt',
  });
}
