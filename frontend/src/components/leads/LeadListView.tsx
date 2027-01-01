import { useCallback, useMemo, useRef, useState } from 'react';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { InDelen } from '@/components/common/InDelen';
import { LoadError } from '@/components/common/LoadError';
import { ResultCount } from '@/components/common/FilterOptions';
import { EmptyState } from '@/components/common/EmptyState';
import { Modal } from '@/components/common/Modal';
import { ChoiceMenuButton, type ChoiceOption } from '@/components/nldd/ChoiceMenuButton';
import { RowActions } from '@/components/nldd/RowActions';
import { NlddButton } from '@/components/nldd/NlddButton';
import { ToolbarAction } from '@/components/nldd/ToolbarAction';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { cellText } from '@/components/inbox/cellText';
import { useIntent } from '@/hooks/useIntent';
import { usePrepareLead } from '@/hooks/usePrepare';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { useLeads, useMergeLeads, useDeleteLead } from '@/hooks/useLeads';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { LeadMetricsBar } from './LeadMetricsBar';
import { leadMatchesSearch } from '@/utils/leadSearch';
import type { Lead, LeadColumn, LeadFilters } from '@/types';
import { isOverdue, formatDateShort, timeAgo } from '@/utils/dates';
import { leadColumnTagColor } from './stageColors';
import { initiatiefTagColor } from '@/components/initiatieven/initiatiefColors';

type LeadSort = '' | 'created_at' | 'updated_at' | 'next_action_date';

const SORT_OPTIONS: ChoiceOption<LeadSort>[] = [
  { value: '', label: 'Op fase' },
  { value: 'created_at', label: 'Aangemaakt' },
  { value: 'updated_at', label: 'Laatst gewijzigd' },
  { value: 'next_action_date', label: 'Volgende actie' },
];

interface LeadListViewProps {
  searchQuery?: string;
  initiatiefId: string;
  assigneeId?: string;
  tag?: string;
  nextActionFilter?: string;
  stageFilter?: string;
}

export function LeadListView({
  searchQuery = '',
  initiatiefId,
  assigneeId,
  tag,
  nextActionFilter,
  stageFilter,
}: LeadListViewProps) {
  const [sortBy, setSortBy] = useState<LeadSort>('');
  // On a phone the checkboxes only show while selecting.
  const [selectMode, setSelectMode] = useState(false);
  const phone = useIsPhone();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [showMergeDialog, setShowMergeDialog] = useState(false);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);

  const filters: LeadFilters = {};
  if (initiatiefId) filters.initiatief_id = initiatiefId;
  if (assigneeId) filters.assignee_id = assigneeId;
  if (tag) filters.tag = tag;
  if (nextActionFilter) filters.next_action_filter = nextActionFilter;
  if (stageFilter) filters.stage = stageFilter;
  if (sortBy) filters.sort_by = sortBy;

  const { data: leads, isLoading, isError, refetch } = useLeads(
    Object.keys(filters).length > 0 ? filters : undefined,
  );
  const { columns } = useLeadColumns(initiatiefId);
  const columnsBySlug = useMemo(() => {
    const map = new Map<string, LeadColumn>();
    for (const c of columns) map.set(c.slug, c);
    return map;
  }, [columns]);
  const { openLeadDetail } = useLeadDetail();
  const mergeMutation = useMergeLeads();
  const deleteLead = useDeleteLead();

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

  const stageIndex = useMemo(() => {
    const map = new Map<string, number>();
    [...columns]
      .sort((a, b) => a.sort_order - b.sort_order)
      .forEach((c, i) => map.set(c.slug, i));
    return map;
  }, [columns]);

  const filteredLeads = useMemo(() => {
    return (leads ?? []).filter((l) => leadMatchesSearch(l, searchQuery));
  }, [leads, searchQuery]);

  // Only what is on screen: a lead that a filter or search took away must not
  // be deleted along with the ones you see.
  const selectedIds = useMemo(
    () => new Set(filteredLeads.filter((l) => picked.has(l.id)).map((l) => l.id)),
    [filteredLeads, picked],
  );
  const selecting = selectedIds.size > 0 || selectMode;

  const sortedLeads = useMemo(() => {
    // Any other order comes sorted from the server.
    if (sortBy) return filteredLeads;
    return [...filteredLeads].sort((a, b) => {
      const sa = stageIndex.get(a.stage) ?? 99;
      const sb = stageIndex.get(b.stage) ?? 99;
      if (sa !== sb) return sa - sb;
      return a.sort_order - b.sort_order;
    });
  }, [filteredLeads, stageIndex, sortBy]);

  if (isLoading) {
    return <LoadingSpinner padding="32" />;
  }
  if (isError && !leads) return <LoadError what="De leads" onRetry={() => void refetch()} />;

  return (
    <nldd-container gap="16">
      <LeadMetricsBar initiatiefId={initiatiefId || undefined} />

      {selecting ? (
        <nldd-toolbar key="selecting" accessible-label="Geselecteerde leads">
          <nldd-toolbar-title slot="start" text={`${selectedIds.size} geselecteerd`} />
          {selectedIds.size === 2 && (
            <ToolbarAction key="merge" priority={3} variant="secondary" text="Samenvoegen" onSelect={() => setShowMergeDialog(true)} />
          )}
          {selectedIds.size > 0 && (
            <ToolbarAction key="delete" priority={2} variant="critical-transparent" text="Verwijderen" icon="trash" onSelect={() => setShowBulkDeleteConfirm(true)} />
          )}
          <ToolbarAction key="stop" priority={4} variant="neutral-transparent" text="Klaar" onSelect={stopSelecting} />
        </nldd-toolbar>
      ) : (
        <nldd-container key="sort" layout="row" gap="8" vertical-alignment="center">
          <nldd-container grow width="0">
            <ChoiceMenuButton value={sortBy} onChange={setSortBy} options={SORT_OPTIONS} accessibleLabel="Sortering" />
          </nldd-container>
          {phone && sortedLeads.length > 0 && (
            <NlddButton variant="neutral-transparent" text="Selecteren" onClick={() => setSelectMode(true)} />
          )}
        </nldd-container>
      )}

      {(searchQuery || assigneeId || tag || nextActionFilter || stageFilter) && (
        <ResultCount text={sortedLeads.length === 1 ? '1 lead' : `${sortedLeads.length} leads`} />
      )}

      {sortedLeads.length === 0 ? (
        <EmptyState
          title="Geen leads gevonden"
          description="Er zijn nog geen leads, of de huidige filters geven geen resultaten."
        />
      ) : phone ? (
        <InDelen rows={sortedLeads} wat="leads">
          {(shown) => (
            <nldd-list appearance="box-base" accessible-label="Leads">
              {shown.map((lead) => (
                <LeadPhoneRow
                  key={lead.id}
                  lead={lead}
                  column={columnsBySlug.get(lead.stage)}
                  selecting={selecting}
                  selected={selectedIds.has(lead.id)}
                  onToggleSelect={() => toggleSelect(lead.id)}
                  onOpen={() => openLeadDetail(lead.id)}
                />
              ))}
            </nldd-list>
          )}
        </InDelen>
      ) : (
        <InDelen rows={sortedLeads} wat="leads">
          {(shown) => (
            <nldd-table
              columns="40px minmax(180px,1.4fr) minmax(120px,1fr) 100px 120px 140px 120px minmax(90px,1fr) 116px"
              sm-columns="40px 1fr"
              md-columns="40px 1.4fr 1fr 140px"
              accessible-label="Leads"
            >
              <nldd-table-row slot="header">
                <nldd-text-cell />
                <nldd-text-cell text="Titel" />
                <nldd-text-cell text="Organisatie" hide-below="md" />
                <nldd-text-cell text="Initiatief" hide-below="lg" />
                <nldd-text-cell text="Fase" hide-below="lg" />
                <nldd-text-cell text="Verantwoordelijke" hide-below="lg" />
                <nldd-text-cell text="Volgende actie" hide-below="lg" />
                <nldd-text-cell text="Tags" hide-below="lg" />
                <nldd-text-cell text="Aangemaakt" hide-below="lg" />
              </nldd-table-row>
              {shown.map((lead: Lead) => (
                <LeadListRow
                  key={lead.id}
                  lead={lead}
                  column={columnsBySlug.get(lead.stage)}
                  selected={selectedIds.has(lead.id)}
                  onToggleSelect={() => toggleSelect(lead.id)}
                  onOpen={() => openLeadDetail(lead.id)}
                />
              ))}
            </nldd-table>
          )}
        </InDelen>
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
                  stageName={columnsBySlug.get(lead.stage)?.name ?? lead.stage}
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

interface LeadListRowProps {
  lead: Lead;
  column: LeadColumn | undefined;
  selected: boolean;
  onToggleSelect: () => void;
  onOpen: () => void;
}

/**
 * One lead row. The checkbox is its own segment (stopping its click from
 * opening the lead), the rest of the row opens the detail panel.
 */
function LeadListRow({ lead, column, selected, onToggleSelect, onOpen }: LeadListRowProps) {
  const checkboxRef = useRef<HTMLElement>(null);
  const rowRef = useRef<HTMLElement>(null);
  useNlddEvent(checkboxRef, 'change', onToggleSelect);
  const prepare = usePrepareLead();
  useIntent(rowRef, () => prepare(lead.id));
  useNlddEvent(rowRef, 'click', useCallback(() => onOpen(), [onOpen]));

  const overdue = lead.next_action_date && isOverdue(lead.next_action_date);

  return (
    <nldd-table-row>
      <nldd-cell width="full">
        <nldd-checkbox ref={checkboxRef} checked={orUndef(selected)} accessible-label={`Selecteer ${lead.title}`} />
      </nldd-cell>
      <nldd-cell width="full">
        <nldd-text weight="bold">
          <p><nldd-button ref={rowRef} text={lead.title} appearance="neutral-transparent" size="inherit" /></p>
        </nldd-text>
      </nldd-cell>
      <nldd-text-cell text={lead.organisatie_eenheid?.naam ?? lead.organization ?? '-'} hide-below="md" />
      {lead.initiatief ? (
        <nldd-cell width="full" hide-below="lg">
          <nldd-tag
            text={lead.initiatief.naam}
            color={initiatiefTagColor(lead.initiatief.kleur)}
            size="sm"
          />
        </nldd-cell>
      ) : (
        <nldd-text-cell text="-" hide-below="lg" />
      )}
      <nldd-cell width="full" hide-below="lg">
        <nldd-tag text={column?.name ?? lead.stage} color={leadColumnTagColor(column?.color ?? 'neutral')} size="sm" />
      </nldd-cell>
      <nldd-text-cell text={lead.assignee?.naam ?? '-'} hide-below="lg" />
      {lead.next_action_date ? (
        <nldd-cell width="full" hide-below="lg">
          <nldd-container layout="row" gap="4" vertical-alignment="center">
            <nldd-icon icon="calendar" size="16" aria-hidden="true" />
            <nldd-text size="sm" color={overdue ? 'critical' : 'content'} weight={overdue ? 'medium' : 'regular'}>
              <p>{formatDateShort(lead.next_action_date)}</p>
            </nldd-text>
          </nldd-container>
        </nldd-cell>
      ) : (
        <nldd-text-cell text="-" hide-below="lg" />
      )}
      <nldd-cell width="full" hide-below="lg">
        <nldd-container layout="wrap" gap="4">
          {lead.tags.slice(0, 3).map((tag) => (
            <nldd-tag key={tag} text={tag} color="neutral" size="sm" />
          ))}
          {lead.tags.length > 3 && (
            <nldd-text size="xs" color="secondary"><p>+{lead.tags.length - 3}</p></nldd-text>
          )}
        </nldd-container>
      </nldd-cell>
      <nldd-text-cell text={timeAgo(lead.created_at)} hide-below="lg" title={formatDateShort(lead.created_at)} />
    </nldd-table-row>
  );
}

/** A lead on a phone: tapping it opens the lead, or ticks it while selecting. */
function LeadPhoneRow({ lead, column, selecting, selected, onToggleSelect, onOpen }: LeadListRowProps & { selecting: boolean }) {
  const rowRef = useRef<HTMLElement>(null);
  const openRef = useRef<HTMLElement>(null);
  useNlddEvent(rowRef, 'change', selecting ? onToggleSelect : undefined);
  const prepare = usePrepareLead();
  useIntent(openRef, () => prepare(lead.id));
  useNlddEvent(openRef, 'click', onOpen);

  const facts = [
    lead.assignee?.naam,
    lead.next_action_date && `Actie ${formatDateShort(lead.next_action_date)}`,
  ].filter(Boolean).join(' · ');
  const summary = (
    <nldd-text-cell
      overline={cellText(lead.organisatie_eenheid?.naam ?? lead.organization ?? '')}
      text={cellText(lead.title)}
    >
      <p slot="supporting-text">
        <nldd-tag text={column?.name ?? lead.stage} color={leadColumnTagColor(column?.color ?? 'neutral')} size="sm" />
        {facts && ` ${facts}`}
        {lead.next_action_date && isOverdue(lead.next_action_date) && <> <nldd-tag text="Te laat" color="critical" size="sm" /></>}
      </p>
    </nldd-text-cell>
  );

  if (selecting) {
    return (
      <nldd-list-item key="select" ref={rowRef} checkbox checked={orUndef(selected)} selected={orUndef(selected)}>
        <nldd-cell>
          <nldd-checkbox decorative checked={orUndef(selected)} />
        </nldd-cell>
        <nldd-spacer-cell size="12" />
        {summary}
      </nldd-list-item>
    );
  }
  return (
    <nldd-list-item key="open">
      <nldd-list-item-segment ref={openRef} button width="full">
        {summary}
      </nldd-list-item-segment>
      <RowActions rowName={lead.title} actions={[{ text: 'Selecteren', icon: 'check-list', onSelect: onToggleSelect }]} />
    </nldd-list-item>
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
