import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getOrgplaatBron,
  getOrgplaatToegang,
  setOrgplaatToegang,
  getOrgplaatVersies,
  getOrgplaten,
  importOrgplaten,
  nieuweOrgplaat,
  updateOrgplaat,
  type OrgPlaatWijziging,
} from '@/api/orgplaten';

export const orgplatenQueryKey = ['orgplaten'] as const;

export function useOrgplaten() {
  return useQuery({
    queryKey: orgplatenQueryKey,
    queryFn: getOrgplaten,
    // The plate follows the organisation, which someone may just have changed.
    staleTime: 0,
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

export function useOrgplaatBron(slug: string | undefined) {
  return useQuery({
    queryKey: [...orgplatenQueryKey, 'bron', slug],
    queryFn: () => getOrgplaatBron(slug!),
    staleTime: 0,
    enabled: !!slug,
  });
}

export function useOrgplaatVersies(slug: string) {
  return useQuery({
    queryKey: [...orgplatenQueryKey, 'versies', slug],
    queryFn: () => getOrgplaatVersies(slug),
  });
}

export function useUpdateOrgplaat(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: OrgPlaatWijziging) => updateOrgplaat(slug, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: orgplatenQueryKey }),
  });
}

/** Which eenheden may read the plates (super admin). */
export function useOrgplaatToegang() {
  return useQuery({
    queryKey: [...orgplatenQueryKey, 'toegang'],
    queryFn: getOrgplaatToegang,
  });
}

export function useSetOrgplaatToegang() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: setOrgplaatToegang,
    onSuccess: (stand) => qc.setQueryData([...orgplatenQueryKey, 'toegang'], stand),
  });
}
