import { useQuery } from '@tanstack/react-query';
import {
  getOpdrachten, getOpdracht, getOpdrachtWijzigingen, createOpdracht, updateOpdracht, deleteOpdracht,
  addOpdrachtNodeKoppeling, removeOpdrachtNodeKoppeling, getNodeFinancieel, getNodeOpdrachten,
  addOpdrachtMember, removeOpdrachtMember, updateOpdrachtMemberRole,
  addOpdrachtEenheid, removeOpdrachtEenheid, updateOpdrachtEenheidRol,
  matchOpdrachtContacts, matchOpdrachtContactsBulk,
} from '@/api/opdrachten';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { withVerantwoordelijke } from '@/utils/relatedNames';
import { queryKeys } from '@/hooks/queryKeys';
import type { OpdrachtCreate, OpdrachtUpdate, OpdrachtNodeCreate, OpdrachtFilters } from '@/types';

export function useOpdrachten(filters?: OpdrachtFilters) {
  return useQuery({
    queryKey: queryKeys.opdrachten.list(filters),
    queryFn: () => getOpdrachten(filters),
  });
}

export function useOpdracht(id: string | undefined) {
  return useQuery({
    queryKey: queryKeys.opdrachten.detail(id),
    queryFn: () => getOpdracht(id!),
    enabled: !!id,
  });
}

export function useOpdrachtWijzigingen(id: string) {
  return useQuery({
    queryKey: queryKeys.opdrachten.wijzigingen(id),
    queryFn: () => getOpdrachtWijzigingen(id),
  });
}

export function useCreateOpdracht() {
  return useMutationWithError({
    mutationFn: (data: OpdrachtCreate) => createOpdracht(data),
    errorMessage: 'Opdracht aanmaken is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all, queryKeys.financieel.all, queryKeys.tasks.lists(), queryKeys.nodes.lists()],
  });
}

export function useUpdateOpdracht() {
  return useMutationWithError({
    mutationFn: ({ id, data }: { id: string; data: OpdrachtUpdate }) => updateOpdracht(id, data),
    // Bedragen niet: die toont het scherm pas als de server ze heeft.
    optimistic: ({ id, data }, client) => ({
      id,
      fields: {
        titel: data.titel,
        beschrijving: data.beschrijving,
        einddatum: data.einddatum,
        ...withVerantwoordelijke(client, data.verantwoordelijke_id),
      },
      within: [queryKeys.opdrachten.all],
    }),
    errorMessage: 'Opdracht bijwerken is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all, queryKeys.financieel.all, queryKeys.tasks.lists(), queryKeys.nodes.lists()],
  });
}

export function useDeleteOpdracht() {
  return useMutationWithError({
    mutationFn: (id: string) => deleteOpdracht(id),
    errorMessage: 'Opdracht verwijderen is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all, queryKeys.financieel.all, queryKeys.nodes.lists()],
  });
}

export function useAddOpdrachtNodeKoppeling() {
  return useMutationWithError({
    mutationFn: ({ opdrachtId, data }: { opdrachtId: string; data: OpdrachtNodeCreate }) =>
      addOpdrachtNodeKoppeling(opdrachtId, data),
    errorMessage: 'Koppeling toevoegen is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all],
  });
}

export function useRemoveOpdrachtNodeKoppeling() {
  return useMutationWithError({
    mutationFn: ({ opdrachtId, koppelingId }: { opdrachtId: string; koppelingId: string }) =>
      removeOpdrachtNodeKoppeling(opdrachtId, koppelingId),
    errorMessage: 'Koppeling verwijderen is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all],
  });
}

export function useNodeFinancieel(nodeId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.financieel.overzicht(nodeId),
    queryFn: () => getNodeFinancieel(nodeId!),
    enabled: !!nodeId,
  });
}

export function useNodeOpdrachten(nodeId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.financieel.opdrachten(nodeId),
    queryFn: () => getNodeOpdrachten(nodeId!),
    enabled: !!nodeId,
  });
}

// --- Member (contactpersonen) ---

export function useAddOpdrachtMember() {
  return useMutationWithError({
    mutationFn: ({ opdrachtId, personId, rol }: { opdrachtId: string; personId: string; rol?: string }) =>
      addOpdrachtMember(opdrachtId, personId, rol),
    errorMessage: 'Contactpersoon toevoegen is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all],
  });
}

export function useRemoveOpdrachtMember() {
  return useMutationWithError({
    mutationFn: ({ opdrachtId, personId, currentRol }: { opdrachtId: string; personId: string; currentRol: string }) =>
      removeOpdrachtMember(opdrachtId, personId, currentRol),
    errorMessage: 'Contactpersoon verwijderen is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all],
  });
}

export function useUpdateOpdrachtMemberRole() {
  return useMutationWithError({
    mutationFn: ({ opdrachtId, personId, currentRol, rol }: { opdrachtId: string; personId: string; currentRol: string; rol: string }) =>
      updateOpdrachtMemberRole(opdrachtId, personId, currentRol, rol),
    errorMessage: 'Rol wijzigen is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all],
  });
}

// --- Eenheid (organisatie-eenheden) ---

export function useAddOpdrachtEenheid() {
  return useMutationWithError({
    mutationFn: ({ opdrachtId, eenheidId, rol }: { opdrachtId: string; eenheidId: string; rol?: string }) =>
      addOpdrachtEenheid(opdrachtId, eenheidId, rol),
    errorMessage: 'Eenheid toevoegen is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all],
  });
}

export function useRemoveOpdrachtEenheid() {
  return useMutationWithError({
    mutationFn: ({ opdrachtId, eenheidId, currentRol }: { opdrachtId: string; eenheidId: string; currentRol: string }) =>
      removeOpdrachtEenheid(opdrachtId, eenheidId, currentRol),
    errorMessage: 'Eenheid verwijderen is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all],
  });
}

export function useUpdateOpdrachtEenheidRol() {
  return useMutationWithError({
    mutationFn: ({ opdrachtId, eenheidId, currentRol, rol }: { opdrachtId: string; eenheidId: string; currentRol: string; rol: string }) =>
      updateOpdrachtEenheidRol(opdrachtId, eenheidId, currentRol, rol),
    errorMessage: 'Rol van de eenheid wijzigen is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all],
  });
}

// --- LLM matching ---

export function useMatchOpdrachtContacts() {
  return useMutationWithError({
    mutationFn: (opdrachtId: string) => matchOpdrachtContacts(opdrachtId),
    errorMessage: 'Contacten koppelen is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all],
  });
}

export function useMatchOpdrachtContactsBulk() {
  return useMutationWithError({
    mutationFn: (force: boolean) => matchOpdrachtContactsBulk(force),
    errorMessage: 'Contacten en eenheden koppelen is niet gelukt',
    invalidateKeys: [queryKeys.opdrachten.all],
  });
}
