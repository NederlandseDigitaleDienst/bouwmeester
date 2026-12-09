import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getOrgplaten, importOrgplaten, nieuweOrgplaat } from '@/api/orgplaten';

export const orgplatenQueryKey = ['orgplaten'] as const;

export function useOrgplaten() {
  return useQuery({
    queryKey: orgplatenQueryKey,
    queryFn: getOrgplaten,
  });
}

export function useImportOrgplaten() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ body, kringId }: { body: unknown; kringId?: string }) => importOrgplaten(body, kringId),
    onSuccess: () => qc.invalidateQueries({ queryKey: orgplatenQueryKey }),
  });
}

export function useNieuweOrgplaat() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: nieuweOrgplaat,
    onSuccess: () => qc.invalidateQueries({ queryKey: orgplatenQueryKey }),
  });
}
