import { useMemo, useState } from 'react';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import {
  useStakeholderAssessments,
  useCreateStakeholderAssessment,
  useUpdateStakeholderAssessment,
  useDeleteStakeholderAssessment,
} from '@/hooks/useStakeholderAssessments';
import { PersonName } from '@/components/people/PersonName';
import { AssessmentFields } from './AssessmentFields';
import { usePeople } from '@/hooks/usePeople';
import type {
  StakeholderAssessment,
  StakeholderScopeType,
} from '@/types';

interface StakeholderTabProps {
  scopeType: StakeholderScopeType;
  scopeId: string;
  readOnly?: boolean;
}

export function StakeholderTab({
  scopeType,
  scopeId,
  readOnly = false,
}: StakeholderTabProps) {
  const { data: assessments = [], isLoading } = useStakeholderAssessments(
    scopeType,
    scopeId,
  );
  const { data: allPeople = [] } = usePeople();
  const createMutation = useCreateStakeholderAssessment();
  const updateMutation = useUpdateStakeholderAssessment();
  const deleteMutation = useDeleteStakeholderAssessment();
  const [addValue, setAddValue] = useState('');

  const availableOptions = useMemo(() => {
    const linkedIds = new Set(assessments.map((a) => a.person_id));
    return allPeople
      .filter((p) => !linkedIds.has(p.id) && !p.is_agent)
      .map((p) => ({ value: p.id, label: p.naam }));
  }, [allPeople, assessments]);

  const handleAdd = async (personId: string) => {
    if (!personId) return;
    await createMutation.mutateAsync({
      person_id: personId,
      scope_type: scopeType,
      scope_id: scopeId,
    });
    setAddValue('');
  };

  const handleUpdate = (
    a: StakeholderAssessment,
    patch: Partial<StakeholderAssessment>,
  ) => {
    updateMutation.mutate({
      id: a.id,
      data: patch,
      scopeType,
      scopeId,
    });
  };

  const handleDelete = (a: StakeholderAssessment) => {
    deleteMutation.mutate({ id: a.id, scopeType, scopeId });
  };

  if (isLoading) {
    return (
      <nldd-container padding-block="24">
        <LoadingSpinner />
      </nldd-container>
    );
  }

  return (
    <nldd-container gap="12">
      {assessments.length === 0 ? (
        <nldd-text size="sm" color="secondary">
          <p>Nog geen belanghebbenden vastgelegd.</p>
        </nldd-text>
      ) : (
        <nldd-list type="form" appearance="box-tinted" accessible-label="Belanghebbenden">
          {assessments.map((a) => (
            <nldd-list-item key={a.id}>
              {/* A row this complex (name, delete action and fields) is more than text-cell can carry, so it goes in
                  a single full-width nldd-cell per the "multiple paragraphs
                  or markup in a row" guidance from the list-with-rows pattern. */}
              <nldd-cell width="full">
                <nldd-container gap="8" padding-block="4">
                  <nldd-container layout="row" gap="8" vertical-alignment="center">
                    <PersonName id={a.person_id} naam={a.person_naam} size="sm" />
                    <nldd-spacer size="flexible" />
                    {!readOnly && (
                      <NlddIconButton
                        icon="trash"
                        accessibleLabel={`${a.person_naam} verwijderen als belanghebbende`}
                        variant="neutral-transparent"
                        size="sm"
                        onClick={() => handleDelete(a)}
                      />
                    )}
                  </nldd-container>
                  <AssessmentFields assessment={a} onChange={(patch) => handleUpdate(a, patch)} readOnly={readOnly} />
                </nldd-container>
              </nldd-cell>
            </nldd-list-item>
          ))}
        </nldd-list>
      )}

      {!readOnly && (
        <nldd-container width="full">
          <CreatableSelect
            value={addValue}
            onChange={(v) => {
              setAddValue(v);
              if (v) handleAdd(v);
            }}
            options={availableOptions}
            placeholder="Persoon toevoegen..."
          />
        </nldd-container>
      )}
    </nldd-container>
  );
}
