import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addKringEenheid,
  addKringSvb,
  createKring,
  createLidmaatschap,
  deleteKring,
  deleteLidmaatschap,
  deleteMijnFoto,
  getKringen,
  getLidmaatschapOpties,
  getLidmaatschappen,
  getMijnKringen,
  getMijnSmoelenboek,
  getSmoelenboek,
  getZichtbareFotos,
  putMijnToestemming,
  putPrivacykeuze,
  removeKringEenheid,
  removeKringSvb,
  syncMij,
  syncPersoon,
  uploadMijnFoto,
  type LidmaatschapScope,
} from '@/api/smoelenboek';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';

const FOTOS = ['smoelenboek', 'fotos'];

/**
 * Whether the backend sees a person behind requests: signed in, or in local
 * dev a person picked in the header (the backend then acts as them).
 */
export function useHeeftPersoon(): boolean {
  const { authenticated } = useAuth();
  const { currentPerson } = useCurrentPerson();
  return authenticated || !!currentPerson;
}
const MIJN = ['smoelenboek', 'mijn'];

/**
 * Every photo the viewer may see, as person id -> version. One request for
 * all avatars on a page; five minutes matches the image cache.
 */
export function useZichtbareFotos(wanted = true) {
  const enabled = useHeeftPersoon() && wanted;
  return useQuery({
    queryKey: FOTOS,
    queryFn: getZichtbareFotos,
    staleTime: 5 * 60 * 1000,
    enabled,
    select: (data) => data.fotos,
  });
}

export function useMijnSmoelenboek() {
  return useQuery({ queryKey: MIJN, queryFn: getMijnSmoelenboek });
}

export const smoelenboekQuery = (kring?: string) => ({
  queryKey: ['smoelenboek', 'lijst', kring ?? ''],
  queryFn: () => getSmoelenboek(kring),
});

export function useSmoelenboek(kring?: string, enabled = true) {
  return useQuery({ ...smoelenboekQuery(kring), enabled });
}

function useInvalidateSmoelenboek() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ['smoelenboek'] });
}

export function useUploadFoto() {
  const invalidate = useInvalidateSmoelenboek();
  return useMutation({
    mutationFn: ({ file, versie }: { file: File; versie: string }) => uploadMijnFoto(file, versie),
    onSuccess: invalidate,
  });
}

export function useToestemming() {
  const invalidate = useInvalidateSmoelenboek();
  // Also after a refusal: the text on screen was out of date.
  return useMutation({ mutationFn: putMijnToestemming, onSettled: invalidate });
}

export function useDeleteFoto() {
  const invalidate = useInvalidateSmoelenboek();
  return useMutation({ mutationFn: deleteMijnFoto, onSuccess: invalidate });
}

export function usePrivacykeuze() {
  const invalidate = useInvalidateSmoelenboek();
  return useMutation({ mutationFn: putPrivacykeuze, onSuccess: invalidate });
}

export const mijnKringenQuery = { queryKey: ['kringen', 'mijn'], queryFn: getMijnKringen, staleTime: 5 * 60 * 1000 };

export function useMijnKringen() {
  const enabled = useHeeftPersoon();
  return useQuery({ ...mijnKringenQuery, enabled });
}

export function useKringen(enabled = true) {
  return useQuery({ queryKey: ['kringen', 'beheer'], queryFn: getKringen, enabled });
}

export function useKringBeheer() {
  const qc = useQueryClient();
  const onSuccess = () => {
    qc.invalidateQueries({ queryKey: ['kringen'] });
    qc.invalidateQueries({ queryKey: ['smoelenboek'] });
  };
  return {
    create: useMutation({ mutationFn: ({ naam, slug }: { naam: string; slug: string }) => createKring(naam, slug), onSuccess }),
    remove: useMutation({ mutationFn: deleteKring, onSuccess }),
    addEenheid: useMutation({
      mutationFn: ({ id, eenheidId }: { id: string; eenheidId: string }) => addKringEenheid(id, eenheidId),
      onSuccess,
    }),
    removeEenheid: useMutation({
      mutationFn: ({ id, eenheidId }: { id: string; eenheidId: string }) => removeKringEenheid(id, eenheidId),
      onSuccess,
    }),
    addSvb: useMutation({
      mutationFn: ({ id, svbId }: { id: string; svbId: string }) => addKringSvb(id, svbId),
      onSuccess,
    }),
    removeSvb: useMutation({
      mutationFn: ({ id, svbId }: { id: string; svbId: string }) => removeKringSvb(id, svbId),
      onSuccess,
    }),
  };
}

export function useLidmaatschappen(scope: LidmaatschapScope, scopeId: string | undefined) {
  return useQuery({
    queryKey: ['mm-lidmaatschap', scope, scopeId],
    queryFn: () => getLidmaatschappen(scope, scopeId!),
    enabled: !!scopeId,
  });
}

export function useLidmaatschapOpties(scope: LidmaatschapScope, scopeId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['mm-lidmaatschap', 'opties', scope, scopeId],
    queryFn: () => getLidmaatschapOpties(scope, scopeId),
    enabled,
  });
}

export function useLidmaatschapBeheer() {
  const qc = useQueryClient();
  const onSuccess = () => qc.invalidateQueries({ queryKey: ['mm-lidmaatschap'] });
  return {
    create: useMutation({ mutationFn: createLidmaatschap, onSuccess }),
    remove: useMutation({ mutationFn: deleteLidmaatschap, onSuccess }),
  };
}

export function useSyncMij() {
  return useMutation({ mutationFn: syncMij });
}

export function useSyncPersoon() {
  return useMutation({ mutationFn: syncPersoon });
}
