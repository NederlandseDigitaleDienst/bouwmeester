import { useMemo, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DetailSection } from '@/components/common/DetailSection';
import { KiesVenster } from '@/components/common/KiesVenster';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import { PersonRow } from '@/components/people/PersonRow';
import { AssessmentFields, HoudingBadge } from '@/components/stakeholders/AssessmentFields';
import { ExpandSegment } from '@/components/stakeholders/ExpandSegment';
import { usePeople } from '@/hooks/usePeople';
import {
  useCreateStakeholderAssessment,
  useDeleteStakeholderAssessment,
  useStakeholderAssessments,
  useUpdateStakeholderAssessment,
} from '@/hooks/useStakeholderAssessments';
import { formatFunctie, type StakeholderAssessment } from '@/types';

/**
 * Who has a stake in the initiatief and how they stand. It gives no rights and
 * nobody hears of it. The same rows as the betrokkenen of a node: a click opens
 * the person, the arrow opens belang, invloed and houding.
 */
export function InitiatiefBelanghebbenden({ initiatiefId, canEdit }: { initiatiefId: string; canEdit: boolean }) {
  const { data: assessments = [], isLoading, isError, refetch } = useStakeholderAssessments('initiatief', initiatiefId);
  const { data: people } = usePeople();
  const create = useCreateStakeholderAssessment();
  const remove = useDeleteStakeholderAssessment();
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<StakeholderAssessment | null>(null);

  const personen = useMemo(() => new Map((people ?? []).map((p) => [p.id, p])), [people]);
  const options = useMemo(() => {
    const linked = new Set(assessments.map((a) => a.person_id));
    return (people ?? [])
      .filter((p) => !linked.has(p.id) && !p.is_agent)
      .map((p) => ({ value: p.id, label: p.naam, description: formatFunctie(p.functie) }));
  }, [people, assessments]);

  // Nothing to read and nothing to add: then the heading is only noise.
  if (!canEdit && !isLoading && !isError && assessments.length === 0) return null;

  return (
    <DetailSection
      onPage
      title="Belanghebbenden"
      count={assessments.length}
      action={canEdit && !isError && (
        <NlddButton variant="neutral-transparent" size="sm" startIcon="plus" text="Toevoegen" accessibleLabel="Belanghebbende toevoegen" onClick={() => setAdding(true)} />
      )}
    >
      <nldd-text size="sm" color="secondary">
        <p>Mensen met een belang bij dit initiatief. Ze krijgen hierdoor geen toegang en geen melding.</p>
      </nldd-text>
      {isLoading ? (
        <LoadingSpinner padding="16" />
      ) : isError ? (
        <LoadError what="De belanghebbenden" onRetry={refetch} />
      ) : assessments.length > 0 && (
        <nldd-list appearance="box-base" dividers="always" accessible-label="Belanghebbenden">
          {assessments.map((a) => (
            <BelanghebbendeRij
              key={a.id}
              assessment={a}
              person={personen.get(a.person_id) ?? { id: a.person_id, naam: a.person_naam }}
              open={openId === a.id}
              onToggle={() => setOpenId((id) => (id === a.id ? null : a.id))}
              canEdit={canEdit}
              onRemove={() => setRemoving(a)}
            />
          ))}
        </nldd-list>
      )}

      {adding && (
        <KiesVenster
          title="Belanghebbende toevoegen"
          label="Persoon"
          placeholder="Kies een persoon"
          verplicht="Er moet een persoon gekozen zijn."
          options={options}
          uitleg="Een belanghebbende krijgt geen toegang en geen melding."
          loading={create.isPending}
          onClose={() => setAdding(false)}
          onAdd={async (personId) => {
            const nieuw = await create.mutateAsync({ person_id: personId, scope_type: 'initiatief', scope_id: initiatiefId });
            setOpenId(nieuw.id);
          }}
        />
      )}

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={() => {
          if (removing) remove.mutate({ id: removing.id, scopeType: 'initiatief', scopeId: initiatiefId });
          setRemoving(null);
        }}
        title="Belanghebbende verwijderen"
        confirmLabel="Verwijder belanghebbende"
        cancelLabel="Behoud belanghebbende"
        variant="danger"
      >
        Wat is vastgelegd over belang, invloed en houding van {removing?.person_naam} gaat weg, met de notitie.
      </ConfirmDialog>
    </DetailSection>
  );
}

function BelanghebbendeRij({ assessment: a, person, open, onToggle, canEdit, onRemove }: {
  assessment: StakeholderAssessment;
  person: React.ComponentProps<typeof PersonRow>['person'];
  open: boolean;
  onToggle: () => void;
  canEdit: boolean;
  onRemove: () => void;
}) {
  const update = useUpdateStakeholderAssessment();
  // Nothing to change and nothing recorded: then the row has no inside.
  const hasInside = canEdit || !!(a.belang || a.invloed || a.houding || a.notitie);
  return (
    <>
      <PersonRow
        person={person}
        details={[a.belang ? `belang ${a.belang}` : null, a.invloed ? `invloed ${a.invloed}` : null]}
        status={a.houding && <HoudingBadge houding={a.houding} />}
      >
        {hasInside && <ExpandSegment label={`Belang en houding van ${a.person_naam}`} expanded={open} onToggle={onToggle} />}
      </PersonRow>
      {open && hasInside && (
        <nldd-list-item>
          <nldd-cell width="full">
            <nldd-container gap="12" padding-block="8">
              <AssessmentFields
                assessment={a}
                onChange={(data) => update.mutate({ id: a.id, data, scopeType: 'initiatief', scopeId: a.scope_id })}
                readOnly={!canEdit}
              />
              {canEdit && (
                <nldd-container layout="row">
                  <NlddButton variant="neutral-transparent" size="sm" startIcon="trash" text="Verwijderen" accessibleLabel={`${a.person_naam} verwijderen als belanghebbende`} onClick={onRemove} />
                </nldd-container>
              )}
            </nldd-container>
          </nldd-cell>
        </nldd-list-item>
      )}
    </>
  );
}
