import { useQuery } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPost } from '@/api/client';
import { queryKeys } from '@/hooks/queryKeys';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { formatDateLong, timeAgo } from '@/utils/dates';

export interface ApiKey {
  id: string;
  naam: string;
  /** The last characters, to recognise it by. */
  hint: string;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
}

/** The only answer with the key itself. */
export interface CreatedApiKey extends ApiKey {
  api_key: string;
}

export interface ApiKeyOfPerson extends ApiKey {
  person_id: string;
  person_naam: string;
}

const both = [queryKeys.apiKeys.mine(), queryKeys.apiKeys.everyone()];

export function useMyApiKeys() {
  return useQuery({
    queryKey: queryKeys.apiKeys.mine(),
    queryFn: () => apiGet<ApiKey[]>('/api/api-keys'),
  });
}

export function useCreateApiKey() {
  return useMutationWithError({
    mutationFn: (naam: string) => apiPost<CreatedApiKey>('/api/api-keys', { naam }),
    errorMessage: 'API-sleutel maken is niet gelukt',
    invalidateKeys: both,
  });
}

export function useRevokeMyApiKey() {
  return useMutationWithError({
    mutationFn: (id: string) => apiDelete(`/api/api-keys/${id}`),
    errorMessage: 'API-sleutel intrekken is niet gelukt',
    invalidateKeys: both,
  });
}

export function useAllApiKeys() {
  return useQuery({
    queryKey: queryKeys.apiKeys.everyone(),
    queryFn: () => apiGet<ApiKeyOfPerson[]>('/api/admin/api-keys'),
  });
}

export function useRevokeAnyApiKey() {
  return useMutationWithError({
    mutationFn: (id: string) => apiDelete(`/api/admin/api-keys/${id}`),
    errorMessage: 'API-sleutel intrekken is niet gelukt',
    invalidateKeys: both,
  });
}

/** What there is to know about a key, in one line under its name. */
export function describeApiKey(key: ApiKey): string {
  const expired = new Date(key.expires_at) <= new Date();
  return [
    `Eindigt op ${key.hint}`,
    key.last_used_at ? `laatst gebruikt: ${timeAgo(key.last_used_at).toLowerCase()}` : 'nog niet gebruikt',
    `${expired ? 'verlopen op' : 'werkt tot'} ${formatDateLong(key.expires_at)}`,
  ].join(' · ');
}
