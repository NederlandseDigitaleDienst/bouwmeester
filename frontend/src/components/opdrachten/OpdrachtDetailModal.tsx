import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { formatDateLong, periodeFoutmelding } from '@/utils/dates';
import { usePermissions } from '@/hooks/usePermissions';
import { useCanGrant } from '@/hooks/useCanGrant';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { AfrondKnop, DetailVenster } from '@/components/common/DetailVenster';
import { DatumVeld, Eigenschap, Eigenschappen, KeuzeVeld, PersoonVeld, TekstVeld, Waarde } from '@/components/common/DetailVelden';
import { useInitiatiefPersonOptions } from '@/hooks/useInitiatiefPersonOptions';
import { DetailSection } from '@/components/common/DetailSection';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { RelatedItemsList } from '@/components/common/RelatedItemsList';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { FccConflict } from './FccConflict';
import { OpdrachtWijzigingen } from './OpdrachtWijzigingen';
import { NlddActionText } from '@/components/nldd/NlddLink';

/** `SyncStatus` -> a tag color of the design system. */
const SYNC_STATUS_TAG_COLOR: Record<SyncStatus, 'success' | 'warning' | 'lintblauw' | 'critical'> = {
  synced: 'success',
  pending_push: 'warning',
  pending_pull: 'lintblauw',
  conflict: 'critical',
  error: 'critical',
};

const STATUS_OPTIES = Object.entries(OPDRACHT_STATUS_LABELS).map(([value, label]) => ({ value, label }));

/** Small "matched by AI" indicator, shown next to a member/eenheid name. */
function AiMatchedTag({ reason, confidence }: { reason?: string | null; confidence?: number | null }) {
  return (
    <nldd-tag
      text="AI"
      icon="sparkles"
      color="warning"
      size="sm"
      title={reason ? `${reason} (${Math.round((confidence ?? 0) * 100)}%)` : 'Door AI gematcht'}
    />
  );
}
import { FccDataSection } from './FccDataSection';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { Select } from '@/components/common/Select';
import { PersonName } from '@/components/people/PersonName';
import { OpdrachtForm } from './OpdrachtForm';
import { TaskCreateForm } from '@/components/tasks/TaskCreateForm';
import {
  useOpdracht, useUpdateOpdracht, useDeleteOpdracht,
  useAddOpdrachtMember, useRemoveOpdrachtMember, useUpdateOpdrachtMemberRole,
  useAddOpdrachtEenheid, useRemoveOpdrachtEenheid, useUpdateOpdrachtEenheidRol,
  useMatchOpdrachtContacts,
} from '@/hooks/useOpdrachten';
import { useTasksByOpdracht } from '@/hooks/useTasks';
import { usePeople } from '@/hooks/usePeople';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { useNodeDetail } from '@/contexts/NodeDetailContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import { useOpdrachtDetail } from '@/contexts/OpdrachtDetailContext';
import {
  OPDRACHT_TYPE_LABELS,
  OPDRACHT_STATUS_LABELS,
  OPDRACHT_CONTACT_ROL_LABELS,
  KOSTENSOORT_LABELS,
  NODE_TYPE_COLORS,
  NODE_TYPE_LABELS,
  OPDRACHT_NODE_RELATIE_LABELS,
  SYNC_STATUS_LABELS,
  OpdrachtType,
  OpdrachtStatus,
  Kostensoort,
  TaskStatus,
  type NodeType,
  type SyncStatus,
  type OpdrachtUpdate,
} from '@/types';
import { formatCurrency, calculateUtilization, formatPercentage } from '@/utils/format';
import { NlddButton } from '@/components/nldd/NlddButton';

interface OpdrachtDetailModalProps {
  opdrachtId: string | null;
  open: boolean;
  onClose: () => void;
}

export function OpdrachtDetailModal({ opdrachtId, open, onClose }: OpdrachtDetailModalProps) {
  const { data: opdracht, isLoading } = useOpdracht(opdrachtId ?? undefined);
  const { data: tasks = [] } = useTasksByOpdracht(opdrachtId);
  const deleteMutation = useDeleteOpdracht();
  const navigate = useNavigate();
  const { openNodeDetail } = useNodeDetail();
  const { openTaskDetail } = useTaskDetail();
  const { opdrachtParentLabel } = useOpdrachtDetail();
  const [showEdit, setShowEdit] = useState(false);
  const { canDeleteOf, hasPermission } = usePermissions();
  const magWijzigen = hasPermission('opdracht:update');
  const updateOpdracht = useUpdateOpdracht();
  const zet = (data: OpdrachtUpdate) => opdrachtId && updateOpdracht.mutateAsync({ id: opdrachtId, data });
  const verantwoordelijken = useInitiatiefPersonOptions(opdracht?.verantwoordelijke ?? null, null);
  const [showTaskCreate, setShowTaskCreate] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addMemberValue, setAddMemberValue] = useState('');
  const [addEenheidValue, setAddEenheidValue] = useState('');

  // Member/eenheid hooks
  const { data: allPeople = [] } = usePeople();
  const { data: allEenheden = [] } = useOrganisatieFlat();
  const addMemberMutation = useAddOpdrachtMember();
  const removeMemberMutation = useRemoveOpdrachtMember();
  const updateMemberRoleMutation = useUpdateOpdrachtMemberRole();
  const addEenheidMutation = useAddOpdrachtEenheid();
  const removeEenheidMutation = useRemoveOpdrachtEenheid();
  const updateEenheidRolMutation = useUpdateOpdrachtEenheidRol();
  const matchContactsMutation = useMatchOpdrachtContacts();

  const members = opdracht?.members ?? [];
  const eenheden = opdracht?.eenheden ?? [];
  const { currentPerson } = useCurrentPerson();
  const canGrant = useCanGrant([...members, ...eenheden]);

  const availablePeopleOptions = useMemo(() => {
    const memberIds = new Set(members.map((m) => m.person_id));
    return allPeople
      .filter((p) => !memberIds.has(p.id) && !p.is_agent)
      .map((p) => ({ value: p.id, label: p.naam }));
  }, [allPeople, members]);

  const availableEenheidOptions = useMemo(() => {
    const linkedIds = new Set(eenheden.map((e) => e.eenheid_id));
    return allEenheden
      .filter((e) => !linkedIds.has(e.id))
      .map((e) => ({ value: e.id, label: e.naam }));
  }, [allEenheden, eenheden]);

  if (!open) return null;

  if (showEdit && opdracht) return <OpdrachtForm opdracht={opdracht} onClose={() => setShowEdit(false)} />;

  const uitnutting = calculateUtilization(opdracht?.budget, opdracht?.gerealiseerd);

  const handleDelete = async () => {
    if (!opdrachtId) return;
    try {
      await deleteMutation.mutateAsync(opdrachtId);
      setShowDeleteConfirm(false);
      onClose();
    } catch {
      setError('De opdracht verwijderen is niet gelukt.');
    }
  };


  const handleAddMember = async (personId: string) => {
    if (!opdrachtId || !personId) return;
    try {
      await addMemberMutation.mutateAsync({ opdrachtId, personId });
      setAddMemberValue('');
    } catch {
      // Refusals are shown as a toast by useMutationWithError.
    }
  };

  const handleRemoveMember = async (personId: string, currentRol: string) => {
    if (!opdrachtId) return;
    try {
      await removeMemberMutation.mutateAsync({ opdrachtId, personId, currentRol });
    } catch {
      // Refusals are shown as a toast by useMutationWithError.
    }
  };

  const handleUpdateMemberRole = async (personId: string, currentRol: string, rol: string) => {
    if (!opdrachtId) return;
    try {
      await updateMemberRoleMutation.mutateAsync({ opdrachtId, personId, currentRol, rol });
    } catch {
      // Refusals are shown as a toast by useMutationWithError.
    }
  };

  const handleAddEenheid = async (eenheidId: string) => {
    if (!opdrachtId || !eenheidId) return;
    try {
      await addEenheidMutation.mutateAsync({ opdrachtId, eenheidId });
      setAddEenheidValue('');
    } catch {
      // Refusals are shown as a toast by useMutationWithError.
    }
  };

  const handleRemoveEenheid = async (eenheidId: string, currentRol: string) => {
    if (!opdrachtId) return;
    try {
      await removeEenheidMutation.mutateAsync({ opdrachtId, eenheidId, currentRol });
    } catch {
      // Refusals are shown as a toast by useMutationWithError.
    }
  };

  const handleUpdateEenheidRol = async (eenheidId: string, currentRol: string, rol: string) => {
    if (!opdrachtId) return;
    try {
      await updateEenheidRolMutation.mutateAsync({ opdrachtId, eenheidId, currentRol, rol });
    } catch {
      // Refusals are shown as a toast by useMutationWithError.
    }
  };

  const handleMatchContacts = () => {
    if (!opdrachtId) return;
    matchContactsMutation.mutate(opdrachtId);
  };

  return (
    <>
      <DetailVenster
        id={opdrachtId}
        open={open}
        onClose={onClose}
        soort={opdracht ? OPDRACHT_TYPE_LABELS[opdracht.type as OpdrachtType] || opdracht.type : 'Opdracht'}
        titel={opdracht?.titel}
        laden={isLoading}
        link={`/opdrachten?opdracht=${opdrachtId}`}
        onTitel={magWijzigen ? (titel) => zet({ titel }) : undefined}
        tags={
          opdracht?.sync_status && (
            <nldd-tag
              text={`FCC: ${SYNC_STATUS_LABELS[opdracht.sync_status as SyncStatus] || opdracht.sync_status}`}
              color={SYNC_STATUS_TAG_COLOR[opdracht.sync_status as SyncStatus] ?? 'neutral'}
              size="sm"
            />
          )
        }
        terugNaar={opdrachtParentLabel}
        stap={magWijzigen && opdracht && (
          <AfrondKnop
            klaar={![OpdrachtStatus.CONCEPT, OpdrachtStatus.ACTIEF].includes(opdracht.status as OpdrachtStatus)}
            onAfronden={() => zet({ status: OpdrachtStatus.AFGEROND })}
            onHeropenen={() => zet({ status: OpdrachtStatus.ACTIEF })}
          />
        )}
        onBewerken={magWijzigen ? () => setShowEdit(true) : undefined}
        onVerwijderen={canDeleteOf('opdracht', opdracht?.created_by_id, opdracht?.opdrachtgever_id, opdracht?.opdrachtnemer_eenheid_id) ? () => setShowDeleteConfirm(true) : undefined}
        aangemaakt={opdracht?.created_at}
        bijgewerkt={opdracht?.updated_at}
      >
        {opdracht && (
          <>
            {/* Error feedback */}
            {error && <nldd-banner variant="critical" size="sm" text={error} />}

            {opdracht.sync_status === 'conflict' && (
              <FccConflict opdracht={opdracht} canResolve={hasPermission('fcc:sync')} />
            )}

            <Eigenschappen>
              <KeuzeVeld
                label="Status"
                options={STATUS_OPTIES}
                value={opdracht.status}
                vast={!magWijzigen}
                onKies={(status) => zet({ status: status as OpdrachtStatus })}
              />
              <PersoonVeld
                persoon={opdracht.verantwoordelijke}
                options={verantwoordelijken}
                vast={!magWijzigen}
                onKies={(verantwoordelijke_id) => zet({ verantwoordelijke_id })}
              />
              <DatumVeld
                label="Einddatum"
                datum={opdracht.einddatum}
                vast={!magWijzigen}
                controleer={(eind) => periodeFoutmelding(opdracht.startdatum, eind)}
                onOpslaan={(einddatum) => zet({ einddatum })}
              />
              {opdracht.startdatum && (
                <Eigenschap label="Startdatum">
                  <Waarde>{formatDateLong(opdracht.startdatum)}</Waarde>
                </Eigenschap>
              )}
              <Eigenschap label="Begrotingsjaar">
                <Waarde>{opdracht.begrotingsjaar}</Waarde>
              </Eigenschap>
              {opdracht.instrument && (
                <Eigenschap label="Instrument">
                  <NlddActionText text={opdracht.instrument.title} size="sm" onClick={() => openNodeDetail(opdracht.instrument!.id, opdracht.titel)} />
                </Eigenschap>
              )}
              {opdracht.opdrachtnemer && (
                <Eigenschap label="Opdrachtnemer">
                  <NlddActionText
                    text={opdracht.opdrachtnemer.afkorting || opdracht.opdrachtnemer.naam}
                    size="sm"
                    onClick={() => { onClose(); navigate(`/organisatie?eenheid=${opdracht.opdrachtnemer!.id}`); }}
                  />
                </Eigenschap>
              )}
              {opdracht.opdrachtgever && (
                <Eigenschap label="Opdrachtgever">
                  <NlddActionText
                    text={opdracht.opdrachtgever.naam}
                    size="sm"
                    onClick={() => { onClose(); navigate(`/organisatie?eenheid=${opdracht.opdrachtgever!.id}`); }}
                  />
                </Eigenschap>
              )}
              {opdracht.referentie && (
                <Eigenschap label="Referentie">
                  <Waarde>{opdracht.referentie}</Waarde>
                </Eigenschap>
              )}
              {opdracht.kostensoort && (
                <Eigenschap label="Kostensoort">
                  <Waarde>{KOSTENSOORT_LABELS[opdracht.kostensoort as Kostensoort] || opdracht.kostensoort}</Waarde>
                </Eigenschap>
              )}
            </Eigenschappen>

            <TekstVeld
              label="Beschrijving"
              placeholder="Waar is deze opdracht voor, en wat levert hij op?"
              tekst={opdracht.beschrijving ?? ''}
              bezig={updateOpdracht.isPending}
              vast={!magWijzigen}
              onOpslaan={(beschrijving) => updateOpdracht.mutateAsync({ id: opdracht.id, data: { beschrijving } })}
            />

            {/* Financial hero */}
            {(opdracht.budget != null || opdracht.gerealiseerd != null) && (
              <nldd-container layout="wrap" gap="32" vertical-alignment="bottom">
                <nldd-container width="fit-content" gap="2">
                  <nldd-text size="xs" weight="medium" color="secondary"><p>Budget</p></nldd-text>
                  <nldd-text size="lg" weight="bold"><p>{formatCurrency(opdracht.budget)}</p></nldd-text>
                </nldd-container>
                {uitnutting !== null && (
                  <nldd-container width="fit-content" gap="2">
                    <nldd-text size="xs" weight="medium" color="secondary"><p>Uitnutting</p></nldd-text>
                    <nldd-text size="lg" weight="bold"><p>{formatPercentage(uitnutting)}</p></nldd-text>
                  </nldd-container>
                )}
                {opdracht.gerealiseerd != null && (
                  <nldd-container width="fit-content" gap="2">
                    <nldd-text size="xs" weight="medium" color="secondary"><p>Gerealiseerd</p></nldd-text>
                    <nldd-text size="lg" weight="bold"><p>{formatCurrency(opdracht.gerealiseerd)}</p></nldd-text>
                  </nldd-container>
                )}
              </nldd-container>
            )}
            {uitnutting !== null && (
              <nldd-progress-bar value={Math.min(uitnutting, 100)} max={100} thickness="sm" value-display="none" />
            )}

            {(opdracht.volgend_jaar_benodigd != null || opdracht.volgend_jaar_aangevraagd != null) && (
              <DetailMetadataGrid
                items={[
              {
                label: 'Volgend jaar benodigd',
                value: opdracht.volgend_jaar_benodigd != null ? formatCurrency(opdracht.volgend_jaar_benodigd) : undefined,
              },
              {
                label: 'Volgend jaar aangevraagd',
                value: opdracht.volgend_jaar_aangevraagd != null ? formatCurrency(opdracht.volgend_jaar_aangevraagd) : undefined,
              },
            ]}
              />
            )}

            {/* FCC data section */}
            {opdracht.fcc_id && opdracht.fcc_raw_data && (
              <FccDataSection
                data={opdracht.fcc_raw_data}
                funnelfase={opdracht.fcc_funnelfase}
                afdeling={opdracht.fcc_afdeling}
                portfolio={opdracht.fcc_portfolio}
                labels={opdracht.fcc_labels}
              />
            )}

            {/* Subsidie section */}
            {opdracht.type === 'subsidie' && (opdracht.subsidieregeling || opdracht.beschikking_nummer) && (
              <DetailSection title="Subsidie-gegevens">
                <DetailMetadataGrid
                  items={[
                    { label: 'Subsidieregeling', value: opdracht.subsidieregeling },
                    { label: 'Beschikking nr.', value: opdracht.beschikking_nummer },
                  ]}
                />
              </DetailSection>
            )}

            {/* Linked nodes */}
            {opdracht.node_koppelingen && opdracht.node_koppelingen.length > 0 && (
              <DetailSection
                title="Gekoppelde onderwerpen"
                count={opdracht.node_koppelingen.length}
              >
                <RelatedItemsList
                  items={opdracht.node_koppelingen.map((koppeling) => ({
                    id: koppeling.id,
                    label: koppeling.node_title || koppeling.node_id,
                    badge: koppeling.node_type ? {
                      text: NODE_TYPE_LABELS[koppeling.node_type as NodeType] ?? koppeling.node_type,
                      color: NODE_TYPE_COLORS[koppeling.node_type as NodeType] ?? 'coolgray',
                      dot: true,
                    } : undefined,
                    secondaryText: koppeling.relatie_type
                      ? OPDRACHT_NODE_RELATIE_LABELS[koppeling.relatie_type] ?? koppeling.relatie_type
                      : undefined,
                    onClick: () => openNodeDetail(koppeling.node_id, opdracht.titel),
                  }))}
                  maxVisible={5}
                  emptyLabel="Geen gekoppelde onderwerpen"
                />
              </DetailSection>
            )}

            {/* Tasks */}
            <DetailSection
              title="Taken"
              count={tasks.length}
              action={
                hasPermission('task:create') && (
                  <NlddButton
                    variant="neutral-transparent"
                    size="sm"
                    startIcon="plus"
                    onClick={() => setShowTaskCreate(true)}
                    text="Toevoegen"
                  />
                )
              }
            >
              <RelatedItemsList
                items={tasks.map((task) => ({
                  id: task.id,
                  label: task.title,
                  icon: task.status === TaskStatus.DONE
                    ? <nldd-icon icon="check-mark-circle" size="16" color="success" aria-hidden="true" />
                    : task.status === TaskStatus.IN_PROGRESS
                      ? <nldd-icon icon="clock" size="16" color="accent" aria-hidden="true" />
                      : <nldd-icon icon="circle" size="16" aria-hidden="true" />,
                  secondaryText: task.assignee?.naam,
                  onClick: () => openTaskDetail(task.id, opdracht.titel),
                }))}
                maxVisible={5}
                emptyLabel="Nog geen taken"
              />
            </DetailSection>

            {/* Contactpersonen */}
            <DetailSection
              title="Contactpersonen"
              count={members.length}
              action={
                magWijzigen && (
                  <NlddButton
                    variant="neutral-transparent"
                    size="sm"
                    startIcon="sparkles"
                    onClick={handleMatchContacts}
                    disabled={matchContactsMutation.isPending}
                    text={matchContactsMutation.isPending ? 'Matchen...' : 'Matchen'}
                  />
                )
              }
            >
              <nldd-container gap="12">
                {members.length > 0 && (
                  <nldd-list appearance="box-tinted" dividers="always">
                    {members.map((member, i) => (
                      <nldd-list-item key={`${member.person_id}-${i}`}>
                        {/* Wraps, so on a phone the role lands below the name. */}
                        <nldd-cell width="full">
                          <nldd-container layout="wrap" gap="8" vertical-alignment="center">
                            <nldd-container grow width="180px">
                              <nldd-container layout="row" gap="8" vertical-alignment="center" min-width="0px">
                                <PersonName id={member.person_id} naam={member.person_naam} />
                                {member.source === 'ai' && (
                                  <AiMatchedTag reason={member.ai_reason} confidence={member.ai_confidence} />
                                )}
                              </nldd-container>
                            </nldd-container>
                            <nldd-container width="144px">
                              {canGrant ? (
                                <Select
                                  value={member.rol}
                                  aria-label="Rol van dit contact"
                                  onChange={(e) => handleUpdateMemberRole(member.person_id, member.rol, e.target.value)}
                                  options={Object.entries(OPDRACHT_CONTACT_ROL_LABELS).map(([value, label]) => ({ value, label }))}
                                />
                              ) : (
                                <nldd-text size="sm" color="secondary">
                                  <p>{OPDRACHT_CONTACT_ROL_LABELS[member.rol] ?? member.rol}</p>
                                </nldd-text>
                              )}
                            </nldd-container>
                          </nldd-container>
                        </nldd-cell>
                        {(canGrant || member.person_id === currentPerson?.id) && (
                          <>
                            <nldd-spacer-cell size="12" />
                            <nldd-cell width="fit-content">
                              <NlddIconButton
                                icon="trash"
                                variant="neutral-transparent"
                                size="sm"
                                accessibleLabel="Verwijderen"
                                onClick={() => handleRemoveMember(member.person_id, member.rol)}
                              />
                            </nldd-cell>
                          </>
                        )}
                      </nldd-list-item>
                    ))}
                  </nldd-list>
                )}

                {canGrant && (
                  <nldd-container width="full">
                    <CreatableSelect
                      value={addMemberValue}
                      onChange={(val) => {
                        setAddMemberValue(val);
                        if (val) handleAddMember(val);
                      }}
                      options={availablePeopleOptions}
                      placeholder="Contactpersoon toevoegen..."
                      emptyMessage="Geen personen gevonden"
                    />
                  </nldd-container>
                )}
              </nldd-container>
            </DetailSection>

            {/* Organisatie-eenheden */}
            <DetailSection
              title="Organisatie-eenheden"
              count={eenheden.length}
            >
              <nldd-container gap="12">
                {eenheden.length > 0 && (
                  <nldd-list appearance="box-tinted" dividers="always">
                    {eenheden.map((eenheid, i) => (
                      <nldd-list-item key={`${eenheid.eenheid_id}-${i}`}>
                        {/* Wraps, so on a phone the role lands below the name. */}
                        <nldd-cell width="full">
                          <nldd-container layout="wrap" gap="8" vertical-alignment="center">
                            <nldd-container grow width="180px">
                              <nldd-container layout="row" gap="8" vertical-alignment="center" min-width="0px">
                                <NlddActionText
                                  text={eenheid.eenheid_naam}
                                  onClick={() => { onClose(); navigate(`/organisatie?eenheid=${eenheid.eenheid_id}`); }}
                                />
                                {eenheid.source === 'ai' && (
                                  <AiMatchedTag reason={eenheid.ai_reason} confidence={eenheid.ai_confidence} />
                                )}
                              </nldd-container>
                            </nldd-container>
                            <nldd-container width="144px">
                              {canGrant ? (
                                <Select
                                  value={eenheid.rol}
                                  aria-label="Rol van deze eenheid"
                                  onChange={(e) => handleUpdateEenheidRol(eenheid.eenheid_id, eenheid.rol, e.target.value)}
                                  options={Object.entries(OPDRACHT_CONTACT_ROL_LABELS).map(([value, label]) => ({ value, label }))}
                                />
                              ) : (
                                <nldd-text size="sm" color="secondary">
                                  <p>{OPDRACHT_CONTACT_ROL_LABELS[eenheid.rol] ?? eenheid.rol}</p>
                                </nldd-text>
                              )}
                            </nldd-container>
                          </nldd-container>
                        </nldd-cell>
                        {canGrant && (
                          <>
                            <nldd-spacer-cell size="12" />
                            <nldd-cell width="fit-content">
                              <NlddIconButton
                                icon="trash"
                                variant="neutral-transparent"
                                size="sm"
                                accessibleLabel="Verwijderen"
                                onClick={() => handleRemoveEenheid(eenheid.eenheid_id, eenheid.rol)}
                              />
                            </nldd-cell>
                          </>
                        )}
                      </nldd-list-item>
                    ))}
                  </nldd-list>
                )}

                {canGrant && (
                  <nldd-container width="full">
                    <CreatableSelect
                      value={addEenheidValue}
                      onChange={(val) => {
                        setAddEenheidValue(val);
                        if (val) handleAddEenheid(val);
                      }}
                      options={availableEenheidOptions}
                      placeholder="Eenheid toevoegen..."
                      emptyMessage="Geen eenheden gevonden"
                    />
                  </nldd-container>
                )}
              </nldd-container>
            </DetailSection>

            <OpdrachtWijzigingen opdrachtId={opdracht.id} />
          </>
        )}
      </DetailVenster>

      <TaskCreateForm
        open={showTaskCreate}
        onClose={() => setShowTaskCreate(false)}
        nodeId={opdracht?.instrument_id ?? undefined}
        opdrachtId={opdrachtId ?? undefined}
      />

      <ConfirmDialog
        open={showDeleteConfirm}
        onClose={() => setShowDeleteConfirm(false)}
        onConfirm={handleDelete}
        title="Opdracht verwijderen"
        confirmLabel="Verwijder opdracht"
        cancelLabel="Behoud opdracht"
        variant="danger"
        loading={deleteMutation.isPending}
      >
        <nldd-rich-text>
          <p>Weet je zeker dat je <strong>{opdracht?.titel}</strong> wilt verwijderen?</p>
          {tasks.length > 0 && (
            <p>
              {tasks.length === 1
                ? 'De gekoppelde taak blijft bestaan, maar hoort dan niet meer bij een opdracht.'
                : `De ${tasks.length} gekoppelde taken blijven bestaan, maar horen dan niet meer bij een opdracht.`}
            </p>
          )}
        </nldd-rich-text>
      </ConfirmDialog>
    </>
  );
}
