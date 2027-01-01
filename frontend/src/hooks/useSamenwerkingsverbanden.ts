import { useQuery } from '@tanstack/react-query';
import {
  getSamenwerkingsverbanden,
  getSamenwerkingsverband,
  createSamenwerkingsverband,
  updateSamenwerkingsverband,
  deleteSamenwerkingsverband,
  addLid,
  updateLid,
  removeLid,
  listForPerson,
} from '@/api/samenwerkingsverbanden';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { queryKeys } from '@/hooks/queryKeys';
import type {
  SamenwerkingsverbandCreate,
  SamenwerkingsverbandLidCreate,
  SamenwerkingsverbandLidUpdate,
  SamenwerkingsverbandUpdate,
} from '@/types';

export function useSamenwerkingsverbanden(filters?: {
  search?: string;
  type?: string;
  actief?: boolean;
}) {
  return useQuery({
    queryKey: queryKeys.samenwerkingsverbanden.list(filters),
    queryFn: () => getSamenwerkingsverbanden(filters),
  });
}

export function useSamenwerkingsverband(id: string | null) {
  return useQuery({
    queryKey: queryKeys.samenwerkingsverbanden.detail(id),
    queryFn: () => getSamenwerkingsverband(id!),
    enabled: !!id,
  });
}

export function useCreateSamenwerkingsverband() {
  return useMutationWithError({
    mutationFn: (data: SamenwerkingsverbandCreate) => createSamenwerkingsverband(data),
    errorMessage: 'Samenwerkingsverband aanmaken is niet gelukt',
    invalidateKeys: [queryKeys.samenwerkingsverbanden.all],
  });
}

export function useUpdateSamenwerkingsverband() {
  return useMutationWithError({
    mutationFn: ({ id, data }: { id: string; data: SamenwerkingsverbandUpdate }) =>
      updateSamenwerkingsverband(id, data),
    errorMessage: 'Samenwerkingsverband bijwerken is niet gelukt',
    invalidateKeys: [queryKeys.samenwerkingsverbanden.all],
  });
}

export function useDeleteSamenwerkingsverband() {
  return useMutationWithError({
    mutationFn: (id: string) => deleteSamenwerkingsverband(id),
    errorMessage: 'Samenwerkingsverband verwijderen is niet gelukt',
    invalidateKeys: [queryKeys.samenwerkingsverbanden.all],
  });
}

export function useAddLid() {
  return useMutationWithError({
    mutationFn: ({ swvId, data }: { swvId: string; data: SamenwerkingsverbandLidCreate }) =>
      addLid(swvId, data),
    errorMessage: 'Lid toevoegen is niet gelukt',
    invalidateKeys: [queryKeys.samenwerkingsverbanden.all],
  });
}

export function useUpdateLid() {
  return useMutationWithError({
    mutationFn: ({
      swvId,
      lidId,
      data,
    }: {
      swvId: string;
      lidId: string;
      data: SamenwerkingsverbandLidUpdate;
    }) => updateLid(swvId, lidId, data),
    errorMessage: 'Lid bijwerken is niet gelukt',
    invalidateKeys: [queryKeys.samenwerkingsverbanden.all],
  });
}

export function useSamenwerkingsverbandenForPerson(
  personId: string | null,
  actief: boolean = true,
) {
  return useQuery({
    queryKey: queryKeys.samenwerkingsverbanden.forPerson(personId, actief),
    queryFn: () => listForPerson(personId!, actief),
    enabled: !!personId,
  });
}

export function useRemoveLid() {
  return useMutationWithError({
    mutationFn: ({ swvId, lidId }: { swvId: string; lidId: string }) =>
      removeLid(swvId, lidId),
    errorMessage: 'Lid verwijderen is niet gelukt',
    invalidateKeys: [queryKeys.samenwerkingsverbanden.all],
  });
}
