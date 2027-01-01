import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createChannelLink,
  deleteChannelLink,
  listCasusKanaalberichten,
  listChannels,
  opnieuwCasusKanaalbericht,
  searchMattermostChannels,
  updateChannelLink,
  type ChannelScope,
  type MattermostChannelLinkCreate,
  type MattermostChannelLinkUpdate,
} from '@/api/mattermostChannels';
import { queryKeys } from '@/hooks/queryKeys';
import { useMutationWithError } from '@/hooks/useMutationWithError';

function scopeQueryKey(scope: ChannelScope) {
  if (scope.type === 'initiatief') {
    return queryKeys.initiatieven.mattermostChannels(scope.id);
  }
  if (scope.type === 'lead') return queryKeys.mattermostChannels.forLead(scope.id);
  return queryKeys.mattermostChannels.forCasus(scope.id);
}

export function useChannels(scope: ChannelScope) {
  return useQuery({
    queryKey: scopeQueryKey(scope),
    queryFn: () => listChannels(scope),
  });
}

/**
 * Wat Bouwmeester over een casus in het kanaal zette, nieuwste eerst. Staat
 * er een bericht nog op versturen, dan kijkt hij zo weer: de status komt
 * pas na de commit, uit een achtergrondtaak. Niet langer dan een minuut,
 * want een taak die vastliep laat de status op wachten staan.
 */
export function useCasusKanaalberichten(casusId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.mattermostChannels.berichtenForCasus(casusId),
    queryFn: () => listCasusKanaalberichten(casusId!),
    enabled: !!casusId,
    refetchInterval: (query) =>
      query.state.data?.some(
        (b) => b.status === 'wacht' && Date.now() - Date.parse(b.created_at) < 60_000,
      )
        ? 2_000
        : false,
  });
}

export function useOpnieuwCasusKanaalbericht(casusId: string | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (berichtId: string) => opnieuwCasusKanaalbericht(casusId!, berichtId),
    onSettled: () => {
      qc.invalidateQueries({
        queryKey: queryKeys.mattermostChannels.berichtenForCasus(casusId),
      });
    },
  });
}

export function useSearchMattermostChannels(q: string) {
  return useQuery({
    queryKey: queryKeys.mattermostChannels.search(q),
    queryFn: () => searchMattermostChannels(q),
    enabled: q.length >= 2,
    staleTime: 30_000,
  });
}

export function useCreateChannelLink(scope: ChannelScope) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: MattermostChannelLinkCreate) => createChannelLink(scope, data),
    onSuccess: () => qc.invalidateQueries({ queryKey: scopeQueryKey(scope) }),
  });
}

/** Een schakelaar staat meteen om, en springt terug als de server weigert. */
export function useUpdateChannelLink(scope: ChannelScope) {
  return useMutationWithError({
    mutationFn: ({ linkId, data }: { linkId: string; data: MattermostChannelLinkUpdate }) =>
      updateChannelLink(linkId, data),
    errorMessage: 'Kanaal aanpassen is niet gelukt',
    invalidateKeys: [scopeQueryKey(scope)],
    optimistic: ({ linkId, data }) => ({ id: linkId, fields: data, within: [scopeQueryKey(scope)] }),
  });
}

export function useDeleteChannelLink(scope: ChannelScope) {
  return useMutationWithError({
    mutationFn: (linkId: string) => deleteChannelLink(linkId),
    errorMessage: 'Kanaal ontkoppelen is niet gelukt',
    invalidateKeys: [scopeQueryKey(scope)],
  });
}
