import { useMemo, useRef, useState } from 'react';
import { ApiError } from '@/api/client';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DetailSection } from '@/components/common/DetailSection';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Select } from '@/components/common/Select';
import { NlddButton } from '@/components/nldd/NlddButton';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { PersonRow } from '@/components/people/PersonRow';
import { AssessmentFields, HoudingBadge } from '@/components/stakeholders/AssessmentFields';
import { useCanGrant } from '@/hooks/useCanGrant';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useNodeStakeholders, useRemoveNodeStakeholder, useUpdateNodeStakeholder } from '@/hooks/useNodes';
import { usePeople } from '@/hooks/usePeople';
import { usePermissions } from '@/hooks/usePermissions';
import {
  useCreateStakeholderAssessment,
  useDeleteStakeholderAssessment,
  useStakeholderAssessments,
  useUpdateStakeholderAssessment,
} from '@/hooks/useStakeholderAssessments';
import { STAKEHOLDER_HOUDING_LABELS, STAKEHOLDER_ROL_LABELS, type NodeStakeholder, type StakeholderAssessmentUpdate } from '@/types';
import { mergeBetrokkenen, type Betrokkene } from '@/utils/betrokkenen';
import { BetrokkeneForm } from './BetrokkeneForm';

const ROL_OPTIONS = Object.entries(STAKEHOLDER_ROL_LABELS).map(([value, label]) => ({ value, label }));

const rolNaam = (rol: string) => STAKEHOLDER_ROL_LABELS[rol] ?? rol;

type Removal = { naam: string } & ({ rol: NodeStakeholder } | { assessmentId: string });

/**
 * The section "Betrokkenen" of a node: everyone around it in one list. A row
 * says who it is, which role they have and how they stand, and opens the
 * person's card like every list; the arrow opens what can be changed.
 *
 * Underneath these stay two things. A role gives rights and sends a message,
 * and belongs to who may grant roles. Belang, invloed and houding give
 * nothing, and the person does not hear of it. So they are added and removed
 * apart from each other, and each keeps its own right.
 */
export function NodeBetrokkenen({ nodeId }: { nodeId: string }) {
  const { data: stakeholders = [], isLoading, isError, refetch } = useNodeStakeholders(nodeId);
  const assessments = useStakeholderAssessments('corpus_node', nodeId);
  const { data: people } = usePeople();
  const { hasPermission } = usePermissions();
  const canAssess = hasPermission('node:update');
  const canGrant = useCanGrant(stakeholders.map((s) => ({ rol: s.rol, person_id: s.person.id })));
  const removeRole = useRemoveNodeStakeholder();
  const removeAssessment = useDeleteStakeholderAssessment();

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ forPerson?: Betrokkene } | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);

  const rows = useMemo(
    () => mergeBetrokkenen(stakeholders, assessments.data ?? [], people ?? []),
    [stakeholders, assessments.data, people],
  );

  if (isLoading || assessments.isLoading) return <LoadingSpinner padding="32" />;
  if (isError) return <LoadError what="De betrokkenen" onRetry={refetch} />;
  // Without the right to read them there is nothing to report: the roles are the list.
  const refused = assessments.error instanceof ApiError && assessments.error.status === 403;
  const assessmentsFailed = assessments.isError && !refused;

  const confirmRemoval = () => {
    if (!removal) return;
    if ('rol' in removal) removeRole.mutate({ nodeId, stakeholderId: removal.rol.id });
    else removeAssessment.mutate({ id: removal.assessmentId, scopeType: 'corpus_node', scopeId: nodeId });
    setRemoval(null);
  };
  const ofRole = !!removal && 'rol' in removal;

  return (
    <DetailSection
      title="Betrokkenen"
      count={rows.length}
      action={
        (canGrant || (canAssess && !assessments.isError)) && (
          <NlddButton variant="neutral-transparent" size="sm" startIcon="plus" onClick={() => setAdding({})} text="Toevoegen" accessibleLabel="Betrokkene toevoegen" />
        )
      }
    >
      {assessmentsFailed && <LoadError what="Belang en houding" onRetry={assessments.refetch} />}
      {rows.length === 0 ? (
        <nldd-text size="sm" color="secondary"><p>Er zijn nog geen betrokkenen bij dit onderwerp.</p></nldd-text>
      ) : (
        <nldd-list appearance="box-tinted" dividers="always" accessible-label="Betrokkenen">
          {rows.map((row) => (
            <BetrokkeneRow
              key={row.personId}
              row={row}
              nodeId={nodeId}
              expanded={expandedId === row.personId}
              onToggle={() => setExpandedId((id) => (id === row.personId ? null : row.personId))}
              canGrant={canGrant}
              canAssess={canAssess && !assessments.isError}
              onGiveRole={() => setAdding({ forPerson: row })}
              onRemove={setRemoval}
            />
          ))}
        </nldd-list>
      )}

      {adding && (
        <BetrokkeneForm
          nodeId={nodeId}
          betrokkenen={rows}
          forPerson={adding.forPerson}
          canGrant={canGrant}
          canAssess={canAssess && !assessments.isError}
          onClose={() => setAdding(null)}
          onAdded={(personId) => {
            setAdding(null);
            setExpandedId(personId);
          }}
        />
      )}

      <ConfirmDialog
        open={!!removal}
        onClose={() => setRemoval(null)}
        onConfirm={confirmRemoval}
        title={ofRole ? 'Rol verwijderen' : 'Belang en houding verwijderen'}
        confirmLabel={ofRole ? 'Verwijder rol' : 'Verwijder belang en houding'}
        cancelLabel={ofRole ? 'Behoud rol' : 'Behoud belang en houding'}
        variant="danger"
      >
        {removal && 'rol' in removal
          ? `${removal.naam} is dan geen ${rolNaam(removal.rol.rol).toLowerCase()} meer bij dit onderwerp. Wat is vastgelegd over belang en houding blijft staan.`
          : `Wat is vastgelegd over belang, invloed en houding van ${removal?.naam} gaat weg, met de notitie. Een rol blijft staan.`}
      </ConfirmDialog>
    </DetailSection>
  );
}

interface BetrokkeneRowProps {
  row: Betrokkene;
  nodeId: string;
  expanded: boolean;
  onToggle: () => void;
  canGrant: boolean;
  canAssess: boolean;
  onGiveRole: () => void;
  onRemove: (removal: Removal) => void;
}

function BetrokkeneRow({ row, nodeId, expanded, onToggle, canGrant, canAssess, onGiveRole, onRemove }: BetrokkeneRowProps) {
  const { naam, person, rollen, assessment } = row;
  const isPhone = useIsPhone();
  const rol = rollen.map((r) => rolNaam(r.rol)).join(', ') || 'Geen rol';
  const houding = assessment?.houding;
  // Nothing to change and nothing recorded: then the row has no inside.
  const hasInside = canGrant || (!person?.is_agent && (canAssess || !!assessment));

  return (
    <>
      <PersonRow
        person={person ?? { id: row.personId, naam }}
        details={[
          // No room for these beside the name on a phone.
          isPhone && rol,
          isPhone && houding && STAKEHOLDER_HOUDING_LABELS[houding],
          assessment?.belang && `belang ${assessment.belang}`,
          assessment?.invloed && `invloed ${assessment.invloed}`,
        ].map((detail) => detail || null)}
        status={
          !isPhone && (
            <nldd-container layout="row" width="fit-content" gap="12" vertical-alignment="center">
              {houding && <HoudingBadge houding={houding} />}
              <nldd-text size="sm" color="secondary"><p>{rol}</p></nldd-text>
            </nldd-container>
          )
        }
      >
        {hasInside && <ExpandSegment naam={naam} expanded={expanded} onToggle={onToggle} />}
      </PersonRow>
      {expanded && hasInside && (
        <nldd-list-item>
          <nldd-cell width="full">
            <nldd-container gap="16" padding-block="8">
              {canGrant && <Rollen row={row} nodeId={nodeId} onRemove={onRemove} />}
              {!person?.is_agent && (canAssess || assessment) && (
                <Assessment row={row} nodeId={nodeId} readOnly={!canAssess} />
              )}
              {canGrant && rollen.length === 0 && (
                <nldd-container layout="row">
                  <NlddButton variant="secondary" size="sm" startIcon="plus" text="Rol geven" onClick={onGiveRole} />
                </nldd-container>
              )}
              {canAssess && assessment && (
                <nldd-container layout="row">
                  <NlddButton
                    variant="neutral-transparent"
                    size="sm"
                    startIcon="trash"
                    text="Belang en houding verwijderen"
                    onClick={() => onRemove({ naam, assessmentId: assessment.id })}
                  />
                </nldd-container>
              )}
            </nldd-container>
          </nldd-cell>
        </nldd-list-item>
      )}
    </>
  );
}

/** Opens the row, next to the part that opens the person's card. */
function ExpandSegment({ naam, expanded, onToggle }: { naam: string; expanded: boolean; onToggle: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onToggle);
  return (
    <nldd-list-item-segment
      ref={ref}
      button
      width="fit-content"
      expanded={orUndef(expanded)}
      disclosure
      accessible-label={`Rol en houding van ${naam}`}
    >
      <nldd-icon-cell icon={expanded ? 'chevron-up' : 'chevron-down'} size="20" color="secondary" />
    </nldd-list-item-segment>
  );
}

/** A field per role: older nodes can have someone in two. */
function Rollen({ row, nodeId, onRemove }: { row: Betrokkene; nodeId: string; onRemove: (removal: Removal) => void }) {
  const update = useUpdateNodeStakeholder();
  return row.rollen.map((r) => (
    <nldd-container key={r.id} layout="row" gap="8" vertical-alignment="bottom">
      <nldd-container grow width="0" max-width="280px">
        <Select
          label="Rol"
          aria-label={`Rol van ${row.naam}`}
          size="sm"
          compact
          value={r.rol}
          onChange={(e) => update.mutate({ nodeId, stakeholderId: r.id, data: { rol: e.target.value } })}
          disabled={update.isPending}
          options={ROL_OPTIONS}
        />
      </nldd-container>
      <NlddButton
        variant="neutral-transparent"
        size="sm"
        startIcon="trash"
        text="Rol verwijderen"
        onClick={() => onRemove({ naam: row.naam, rol: r })}
      />
    </nldd-container>
  ));
}

function Assessment({ row, nodeId, readOnly }: { row: Betrokkene; nodeId: string; readOnly: boolean }) {
  const create = useCreateStakeholderAssessment();
  const update = useUpdateStakeholderAssessment();
  const change = (data: StakeholderAssessmentUpdate) => {
    if (row.assessment) {
      update.mutate({ id: row.assessment.id, data, scopeType: 'corpus_node', scopeId: nodeId });
    } else {
      create.mutate({ person_id: row.personId, scope_type: 'corpus_node', scope_id: nodeId, ...data });
    }
  };
  return (
    // Until the first value is saved there is no row to change: a second one would be a second row.
    <AssessmentFields assessment={row.assessment} onChange={change} readOnly={readOnly} disabled={create.isPending} />
  );
}
