import { useQuery } from '@tanstack/react-query';
import {
  getStakeholderAssessments,
  createStakeholderAssessment,
  updateStakeholderAssessment,
  deleteStakeholderAssessment,
} from '@/api/stakeholderAssessments';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import type {
  StakeholderAssessmentCreate,
  StakeholderAssessmentUpdate,
  StakeholderScopeType,
} from '@/types';

interface Scope {
  scopeType: StakeholderScopeType;
  scopeId: string;
}

const key = (scopeType: StakeholderScopeType, scopeId: string) =>
  ['stakeholder-assessments', scopeType, scopeId] as const;

export function useStakeholderAssessments(
  scopeType: StakeholderScopeType,
  scopeId: string | undefined,
) {
  return useQuery({
    queryKey: key(scopeType, scopeId ?? ''),
    queryFn: () => getStakeholderAssessments(scopeType, scopeId!),
    enabled: !!scopeId,
  });
}

export function useCreateStakeholderAssessment() {
  return useMutationWithError({
    mutationFn: (data: StakeholderAssessmentCreate) => createStakeholderAssessment(data),
    errorMessage: 'Fout bij vastleggen van belang en houding',
    alsoInvalidate: (_data, { scope_type, scope_id }) => [key(scope_type, scope_id)],
  });
}

export function useUpdateStakeholderAssessment() {
  return useMutationWithError({
    mutationFn: ({ id, data }: Scope & { id: string; data: StakeholderAssessmentUpdate }) =>
      updateStakeholderAssessment(id, data),
    optimistic: ({ id, data, scopeType, scopeId }) => ({ id, fields: data, within: [key(scopeType, scopeId)] }),
    errorMessage: 'Fout bij bijwerken van belang en houding',
    alsoInvalidate: (_data, { scopeType, scopeId }) => [key(scopeType, scopeId)],
  });
}

export function useDeleteStakeholderAssessment() {
  return useMutationWithError({
    mutationFn: ({ id }: Scope & { id: string }) => deleteStakeholderAssessment(id),
    errorMessage: 'Fout bij verwijderen van belang en houding',
    alsoInvalidate: (_data, { scopeType, scopeId }) => [key(scopeType, scopeId)],
  });
}
