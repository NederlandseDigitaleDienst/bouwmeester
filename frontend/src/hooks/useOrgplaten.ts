import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getOrgplaatNamen, getOrgplaten, importOrgplaten, koppelOrgplaatNamen, nieuweOrgplaat } from '@/api/orgplaten';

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

export function useOrgplaatNamen() {
  return useQuery({
    queryKey: [...orgplatenQueryKey, 'namen'],
    queryFn: getOrgplaatNamen,
  });
}

export function useKoppelOrgplaatNamen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: koppelOrgplaatNamen,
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
