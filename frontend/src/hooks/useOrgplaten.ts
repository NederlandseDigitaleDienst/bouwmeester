import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  getOrgplaatBron,
  getOrgplaatToegang,
  setOrgplaatToegang,
  getOrgplaatVergelijking,
  koppelOrgplaatVakken,
  neemOrgplaatOver,
  getOrgplaatNamen,
  getOrgplaatVersies,
  getOrgplaten,
  importOrgplaten,
  koppelOrgplaatNamen,
  nieuweOrgplaat,
  updateOrgplaat,
  type OrgPlaatOvername,
  type OrgPlaatWijziging,
  type VakKoppeling,
} from '@/api/orgplaten';
import { queryKeys } from '@/hooks/queryKeys';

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

export function useOrgplaatBron(slug: string | undefined) {
  return useQuery({
    queryKey: [...orgplatenQueryKey, 'bron', slug],
    queryFn: () => getOrgplaatBron(slug!),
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

export function useOrgplaatVergelijking(slug: string) {
  return useQuery({
    queryKey: [...orgplatenQueryKey, 'vergelijking', slug],
    queryFn: () => getOrgplaatVergelijking(slug),
    enabled: !!slug,
  });
}

/** Say what boxes stand for; the answer is the new comparison. */
export function useKoppelOrgplaatVakken(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vakken: VakKoppeling[]) => koppelOrgplaatVakken(slug, vakken),
    onSuccess: (stand) => {
      qc.setQueryData([...orgplatenQueryKey, 'vergelijking', slug], stand);
      return qc.invalidateQueries({ queryKey: [...orgplatenQueryKey, 'bron'] });
    },
  });
}

/** Change the organisation where the plate is right. */
export function useNeemOrgplaatOver(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: OrgPlaatOvername) => neemOrgplaatOver(slug, body),
    onSettled: () =>
      Promise.all(
        [orgplatenQueryKey, queryKeys.organisatie.all, queryKeys.people.all].map((queryKey) =>
          qc.invalidateQueries({ queryKey }),
        ),
      ),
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
