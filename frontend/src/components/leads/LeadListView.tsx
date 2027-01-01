import { useCallback, useMemo, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Groepen } from '@/components/common/Groepen';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { LijstLeeg } from '@/components/common/LijstLeeg';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';
import { isStilstand } from '@/components/common/stilstand';
import { NlddButton } from '@/components/nldd/NlddButton';
import { ToolbarAction } from '@/components/nldd/ToolbarAction';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import { useDeleteLead, useLeadMetrics, useLeads, useMergeLeads, useMoveLead, useUpdateLead } from '@/hooks/useLeads';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { usePeople } from '@/hooks/usePeople';
import { usePrepareLead } from '@/hooks/usePrepare';
import { LeadStage } from '@/types';
import type { Lead, LeadFilters, Stilstand } from '@/types';
import { formatDateShort, isOverdue, timeAgo } from '@/utils/dates';
import { leadMatchesSearch } from '@/utils/leadSearch';
import { previewText } from '@/utils/richtext';
import { sorteer } from '@/utils/sorteer';
import { kort } from '@/utils/tekst';
import { LeadStilstandModal } from './LeadStilstandModal';

export type LeadSort = '' | 'created_at' | 'updated_at' | 'next_action_date' | 'title';

interface LeadListViewProps {
  searchQuery?: string;
  initiatiefId: string;
  assigneeId?: string;
  tag?: string;
  nextActionFilter?: string;
  stageFilter?: string;
  /** Leeg: per fase, en daarbinnen zoals op het bord. */
  sortBy?: LeadSort;
}

/**
 * The leads of an initiatief in one list, per fase in the order of the board.
 * What just came in stands first, with what you do with it on the row: pick it
 * up, give it to someone, or put it in the koelkast. In another order the list
 * is one whole and every row names its fase.
 */
export function LeadListView({
  searchQuery = '',
  initiatiefId,
  assigneeId,
  tag,
  nextActionFilter,
  stageFilter,
  sortBy = '',
}: LeadListViewProps) {
  // On a phone the checkboxes only show while selecting.
  const [selectMode, setSelectMode] = useState(false);
  const phone = useIsPhone();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [showMergeDialog, setShowMergeDialog] = useState(false);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [assigning, setAssigning] = useState<Lead | null>(null);
  // De leads die naar de koelkast gaan: eerst wie en waarom, voor allemaal hetzelfde.
  const [naarKoelkast, setNaarKoelkast] = useState<string[] | null>(null);

  const filters: LeadFilters = { initiatief_id: initiatiefId };
  if (assigneeId) filters.assignee_id = assigneeId;
  if (tag) filters.tag = tag;
  if (nextActionFilter) filters.next_action_filter = nextActionFilter;
  if (stageFilter) filters.stage = stageFilter;
  if (sortBy && sortBy !== 'title') filters.sort_by = sortBy;

  const { data: leads, isLoading, isError, refetch } = useLeads(filters);
  const { data: metrics } = useLeadMetrics(initiatiefId);
  const { columns: unordered } = useLeadColumns(initiatiefId);
  const columns = useMemo(() => [...unordered].sort((a, b) => a.sort_order - b.sort_order), [unordered]);
  const stageName = (slug: string) => columns.find((c) => c.slug === slug)?.name ?? slug;
  // Picked up is the column after the inbox. An initiatief has its own columns,
  // so "Verkennen" may not be one of them.
  const pickedUpStage = useMemo(() => {
    if (columns.some((c) => c.slug === LeadStage.VERKENNEN)) return LeadStage.VERKENNEN;
    const next = columns.find((c) => c.slug !== LeadStage.INBOX && c.slug !== LeadStage.DONE && !isStilstand(c.slug));
    return next?.slug ?? LeadStage.INBOX;
  }, [columns]);

  const { openLeadDetail } = useLeadDetail();
  const prepare = usePrepareLead();
  const { currentPerson } = useCurrentPerson();
  const { data: people } = usePeople();
  const mergeMutation = useMergeLeads();
  const deleteLead = useDeleteLead();
  const updateLead = useUpdateLead();
  const moveLead = useMoveLead();

  const toggleSelect = (id: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const stopSelecting = () => {
    setPicked(new Set());
    setSelectMode(false);
  };

  const allLeads = leads ?? [];
  const gefilterd = !!(searchQuery || assigneeId || tag || nextActionFilter || stageFilter);
  const shown = useMemo(() => (leads ?? []).filter((l) => leadMatchesSearch(l, searchQuery)), [leads, searchQuery]);

  // Only what is on screen: a lead that a filter or search took away must not
  // be deleted along with the ones you see.
  const selectedIds = useMemo(
    () => new Set(shown.filter((l) => picked.has(l.id)).map((l) => l.id)),
    [shown, picked],
  );
  const selecting = selectedIds.size > 0 || selectMode;
  // Picking up moves a lead on and puts your name on it, so only for what nobody took yet.
  const onlyNew = selectedIds.size > 0 && shown.every((l) => !selectedIds.has(l.id) || l.stage === LeadStage.INBOX);

  const groups = useMemo(() => {
    if (sortBy) {
      // Any other order than the title comes sorted from the server.
      const rows = sortBy === 'title' ? sorteer(shown, (l) => l.title) : shown;
      return [{ stage: null as string | null, rows }];
    }
    const order = [...columns.map((c) => c.slug)];
    for (const lead of shown) if (!order.includes(lead.stage)) order.push(lead.stage);
    return order
      .map((stage: string | null) => ({
        stage,
        rows: shown.filter((l) => l.stage === stage).sort((a, b) => a.sort_order - b.sort_order),
      }))
      .filter((group) => group.rows.length > 0);
  }, [shown, columns, sortBy]);

  const personOptions = useMemo(
    () =>
      (people ?? [])
        .filter((p) => p.is_active && p.id !== currentPerson?.id)
        .sort((a, b) => a.naam.localeCompare(b.naam))
        .map((p) => ({ value: p.id, label: p.naam })),
    [people, currentPerson],
  );

  const claim = (id: string) =>
    updateLead.mutateAsync({ id, data: { assignee_id: currentPerson!.id, stage: pickedUpStage } });

  /** What failed stays selected; the toast says why. */
  const keepFailed = (ids: string[], results: PromiseSettledResult<unknown>[]) => {
    const done = new Set(ids.filter((_, i) => results[i].status === 'fulfilled'));
    setPicked((prev) => new Set([...prev].filter((id) => !done.has(id))));
    if (done.size === ids.length) setSelectMode(false);
  };
  const claimAll = async () => {
    if (!currentPerson) return;
    const ids = [...selectedIds];
    keepFailed(ids, await Promise.allSettled(ids.map(claim)));
  };
  const zetInKoelkast = async (ids: string[], stilstand: Stilstand) => {
    keepFailed(ids, await Promise.allSettled(
      ids.map((id) => moveLead.mutateAsync({ id, stage: LeadStage.KOELKAST, stilstand })),
    ));
  };
  const assign = (personId: string) => {
    if (!assigning || !personId) return; // the clear button
    updateLead.mutate(
      { id: assigning.id, data: { assignee_id: personId, stage: pickedUpStage } },
      { onSuccess: () => setAssigning(null) },
    );
  };

  if (isLoading) return <LoadingSpinner padding="32" />;
  if (isError && !leads) return <LoadError what="De leads" onRetry={() => void refetch()} />;
  if (shown.length === 0) {
    return <LijstLeeg wat="leads" gefilterd={gefilterd} uitleg="Maak er een aan met Nieuwe lead." />;
  }

  const row = (lead: Lead) => {
    const isNew = lead.stage === LeadStage.INBOX;
    const others = (lead.contact_names?.length ?? 0) - 1;
    return (
      <LijstRij
        key={lead.id}
        titel={lead.title}
        onOpen={() => openLeadDetail(lead.id)}
        onIntent={() => prepare(lead.id)}
        keuze={{ gekozen: selectedIds.has(lead.id), bezig: selecting, onToggle: () => toggleSelect(lead.id) }}
        feiten={[
          lead.organisatie_eenheid?.naam ?? lead.organization,
          lead.assignee?.naam ?? (isNew ? null : 'Nog niemand'),
          isNew && lead.brought_by && `via ${lead.brought_by.naam}`,
          isNew && others >= 0 && `contact ${lead.contact_names[0]}${others > 0 ? ` +${others}` : ''}`,
          isNew && lead.attachment_count > 0 && (lead.attachment_count === 1 ? '1 bijlage' : `${lead.attachment_count} bijlagen`),
          // How long it has been waiting, or what the list is sorted by.
          (isNew || sortBy === 'created_at') && `${timeAgo(lead.created_at)} binnengekomen`,
          sortBy === 'updated_at' && `gewijzigd ${timeAgo(lead.updated_at ?? lead.created_at)}`,
        ]}
        tekst={isNew ? kort(previewText(lead.description), 100) : null}
        tags={lead.tags}
        // Under the name of its fase it says the same on every row.
        status={sortBy ? { tekst: stageName(lead.stage) } : undefined}
        datum={lead.next_action_date
          ? { tekst: formatDateShort(lead.next_action_date), laat: isOverdue(lead.next_action_date) }
          : null}
        {...(isNew ? {
          knop: {
            tekst: 'Oppakken', icon: 'check-mark', disabled: !currentPerson,
            onClick: () => void claim(lead.id).catch(() => undefined), // the toast says why
          },
          acties: [
            { text: 'Toewijzen aan iemand', icon: 'person-badge-plus', onSelect: () => setAssigning(lead) },
            { text: 'Naar koelkast', icon: 'snowflake', onSelect: () => setNaarKoelkast([lead.id]) },
          ],
        } : {})}
      />
    );
  };

  const newIds = shown.filter((l) => l.stage === LeadStage.INBOX).map((l) => l.id);
  const total = shown.length === 1 ? '1 lead' : `${shown.length} leads`;
  const stale = !gefilterd && metrics && metrics.stale_count > 0 ? `, ${metrics.stale_count} inactief` : '';

  return (
    <nldd-container gap="16">
      {/* Always there, so the list does not move when the first one is picked. */}
      {selecting ? (
        <nldd-toolbar key="selecting" accessible-label="Geselecteerde leads">
          <nldd-toolbar-title slot="start" text={`${selectedIds.size} geselecteerd`} />
          {onlyNew && (
            <ToolbarAction key="claim" priority={4} variant="primary" text="Oppakken" onSelect={() => void claimAll()} disabled={!currentPerson} />
          )}
          {onlyNew && (
            <ToolbarAction key="koelkast" priority={3} variant="secondary" text="Koelkast" icon="snowflake" onSelect={() => setNaarKoelkast([...selectedIds])} />
          )}
          {selectedIds.size === 2 && (
            <ToolbarAction key="merge" priority={2} variant="secondary" text="Samenvoegen" onSelect={() => setShowMergeDialog(true)} />
          )}
          {selectedIds.size > 0 && (
            <ToolbarAction key="delete" priority={1} variant="critical-transparent" text="Verwijderen" icon="trash" onSelect={() => setShowBulkDeleteConfirm(true)} />
          )}
          <ToolbarAction key="stop" priority={5} variant="neutral-transparent" text="Klaar" onSelect={stopSelecting} />
        </nldd-toolbar>
      ) : (
        <nldd-toolbar key="total" accessible-label="Leads selecteren">
          <nldd-toolbar-title slot="start" text={`${total}${stale}`} />
          {phone && (
            <ToolbarAction key="start" priority={1} variant="neutral-transparent" text="Selecteren" onSelect={() => setSelectMode(true)} />
          )}
        </nldd-toolbar>
      )}

      <Groepen groepen={groups} aantal={({ rows }) => rows.length} gap="16">
        {({ stage, rows }) => (
          <nldd-container key={stage ?? 'alles'} gap="8">
            {stage && (
              <nldd-container layout="row" gap="8" vertical-alignment="center">
                <nldd-container grow width="0">
                  <nldd-title size="display-6" heading-level={2} text={`${stageName(stage)} (${rows.length})`} />
                </nldd-container>
                {stage === LeadStage.INBOX && rows.length > 1 && (!phone || selecting) && (
                  <NlddButton
                    variant="neutral-transparent"
                    size="sm"
                    text="Alles selecteren"
                    onClick={() => setPicked((prev) => new Set([...prev, ...newIds]))}
                  />
                )}
              </nldd-container>
            )}
            <Lijst rijen={rows} wat="leads" label={stage ? `Leads: ${stageName(stage)}` : 'Leads'}>{row}</Lijst>
          </nldd-container>
        )}
      </Groepen>

      <Modal open={!!assigning} onClose={() => setAssigning(null)} title="Toewijzen" entityLabel={assigning?.title} size="sm">
        <CreatableSelect
          label="Wie pakt deze lead op?"
          value=""
          onChange={assign}
          options={personOptions}
          placeholder="Zoek een persoon..."
          hideOptional
        />
      </Modal>
      {naarKoelkast && (
        <LeadStilstandModal
          soort="koelkast"
          naam={
            naarKoelkast.length === 1
              ? (shown.find((l) => l.id === naarKoelkast[0])?.title ?? '1 lead')
              : `${naarKoelkast.length} leads`
          }
          onOpslaan={(stilstand) => zetInKoelkast(naarKoelkast, stilstand)}
          onClose={() => setNaarKoelkast(null)}
        />
      )}

      {showMergeDialog && (
        <Modal
          open={showMergeDialog}
          onClose={() => setShowMergeDialog(false)}
          title="Leads samenvoegen"
          size="md"
        >
          <nldd-container gap="16">
            <nldd-text size="sm" color="secondary">
              <p>
                Kies de lead die je wilt behouden. De andere lead wordt hierin samengevoegd
                (activiteiten, contacten, tags en bijlagen worden overgenomen).
              </p>
            </nldd-text>
            {Array.from(selectedIds).map((id) => {
              const lead = allLeads.find((l) => l.id === id);
              if (!lead) return null;
              return (
                <MergeCandidateCard
                  key={id}
                  lead={lead}
                  stageName={stageName(lead.stage)}
                  disabled={mergeMutation.isPending}
                  onPick={async () => {
                    const otherId = Array.from(selectedIds).find((x) => x !== id)!;
                    try {
                      await mergeMutation.mutateAsync({ sourceId: otherId, targetId: id });
                    } catch {
                      return; // The toast says why.
                    }
                    setShowMergeDialog(false);
                    stopSelecting();
                  }}
                />
              );
            })}
          </nldd-container>
        </Modal>
      )}

      <ConfirmDialog
        open={showBulkDeleteConfirm}
        onClose={() => setShowBulkDeleteConfirm(false)}
        onConfirm={async () => {
          // What could not go (a lead with a casus) stays selected, and does
          // not stop the rest; the toast says why.
          const failed: string[] = [];
          for (const id of selectedIds) {
            try {
              await deleteLead.mutateAsync(id);
            } catch {
              failed.push(id);
            }
          }
          setPicked(new Set(failed));
          if (failed.length === 0) setSelectMode(false);
          setShowBulkDeleteConfirm(false);
        }}
        title="Leads verwijderen"
        confirmLabel="Verwijder leads"
        cancelLabel="Behoud leads"
        variant="danger"
        loading={deleteLead.isPending}
      >
        {selectedIds.size} lead{selectedIds.size !== 1 ? 's' : ''} verwijderen?
      </ConfirmDialog>
    </nldd-container>
  );
}

interface MergeCandidateCardProps {
  lead: Lead;
  stageName: string;
  disabled: boolean;
  onPick: () => void;
}

function MergeCandidateCard({ lead, stageName, disabled, onPick }: MergeCandidateCardProps) {
  const ref = useRef<HTMLElement>(null);
  // The guard is here because the element cannot carry one: `nldd-card` has no
  // `disabled` attribute, and `aria-disabled` on it is inert — the button in
  // its shadow root stays operable, so a merge already in flight can be fired
  // again while a screen reader announces the card as disabled. `disabled` is
  // the mutation's pending state.
  useNlddEvent(
    ref,
    'click',
    useCallback(() => {
      if (disabled) return;
      onPick();
    }, [disabled, onPick]),
  );

  return (
    <nldd-card
      ref={ref}
      button={orUndef(!disabled)}
      accessible-label={
        disabled ? `${lead.title} (samenvoegen loopt)` : lead.title
      }
    >
      <nldd-container padding="16">
        {/* nldd-text, not nldd-text-cell: in a stack a cell has no height of its
            own, and the line below it lands on top of its text. */}
        <nldd-text><p>{lead.title}</p></nldd-text>
        <nldd-text size="sm" color="secondary">
          <p>{lead.organization ?? 'geen organisatie'} - {stageName}</p>
        </nldd-text>
        <nldd-text size="xs" color="accent"><p>← Deze behouden</p></nldd-text>
      </nldd-container>
    </nldd-card>
  );
}
