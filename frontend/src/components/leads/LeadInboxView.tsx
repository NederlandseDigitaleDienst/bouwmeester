import { Fragment, useMemo, useState, useRef } from 'react';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { InDelen } from '@/components/common/InDelen';
import { LoadError } from '@/components/common/LoadError';
import { EmptyState } from '@/components/common/EmptyState';
import { ToolbarAction } from '@/components/nldd/ToolbarAction';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { Modal } from '@/components/common/Modal';
import { cellText } from '@/components/inbox/cellText';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import type { MenuAction } from '@/components/nldd/ActionMenu';
import { RowActions } from '@/components/nldd/RowActions';
import { useIntent } from '@/hooks/useIntent';
import { usePrepareLead } from '@/hooks/usePrepare';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useLeads, useUpdateLead, useMoveLead } from '@/hooks/useLeads';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePeople } from '@/hooks/usePeople';
import { LeadStage } from '@/types';
import type { Lead, LeadFilters, Stilstand } from '@/types';
import { LeadStilstandModal } from './LeadStilstandModal';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import { isStilstand } from '@/components/common/stilstand';
import { leadMatchesSearch } from '@/utils/leadSearch';
import { timeAgo, formatDateShort } from '@/utils/dates';
import { richTextToPlain } from '@/utils/richtext';
import { kort } from '@/utils/tekst';

interface LeadInboxViewProps {
  searchQuery?: string;
  initiatiefId: string;
}

type DateGroup = 'vandaag' | 'gisteren' | 'deze_week' | 'ouder';

const DATE_GROUP_LABELS: Record<DateGroup, string> = {
  vandaag: 'Vandaag',
  gisteren: 'Gisteren',
  deze_week: 'Deze week',
  ouder: 'Ouder',
};

function getDateGroup(dateStr: string): DateGroup {
  const date = new Date(dateStr);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);

  if (date >= today) return 'vandaag';
  if (date >= yesterday) return 'gisteren';
  if (date >= weekAgo) return 'deze_week';
  return 'ouder';
}

export function LeadInboxView({
  searchQuery = '',
  initiatiefId,
}: LeadInboxViewProps) {
  const filters: LeadFilters = { stage: LeadStage.INBOX };
  if (initiatiefId) filters.initiatief_id = initiatiefId;

  const { data: leads, isLoading, isError, refetch } = useLeads(filters);
  const { columns } = useLeadColumns(initiatiefId);
  // Picked up is the column after the inbox. An initiatief has its own columns,
  // so "Verkennen" may not be one of them.
  const pickedUpStage = useMemo(() => {
    if (columns.some((c) => c.slug === LeadStage.VERKENNEN)) return LeadStage.VERKENNEN;
    const next = [...columns]
      .sort((a, b) => a.sort_order - b.sort_order)
      .find((c) => c.slug !== LeadStage.INBOX && c.slug !== LeadStage.DONE && !isStilstand(c.slug));
    return next?.slug ?? LeadStage.INBOX;
  }, [columns]);
  const { data: people } = usePeople();
  const { openLeadDetail } = useLeadDetail();
  const { currentPerson } = useCurrentPerson();
  const updateLead = useUpdateLead();
  const moveLead = useMoveLead();

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // On a phone the checkboxes only show while selecting: there a tap opens the
  // lead, and the checkbox column would cost a tenth of the row.
  const [selectMode, setSelectMode] = useState(false);
  const phone = useIsPhone();
  const [assigning, setAssigning] = useState<Lead | null>(null);

  const filteredLeads = useMemo(() => {
    return (leads ?? []).filter((l) => leadMatchesSearch(l, searchQuery));
  }, [leads, searchQuery]);

  const grouped = useMemo(() => {
    const groups: Record<DateGroup, Lead[]> = {
      vandaag: [],
      gisteren: [],
      deze_week: [],
      ouder: [],
    };
    for (const lead of filteredLeads) {
      groups[getDateGroup(lead.created_at)].push(lead);
    }
    return groups;
  }, [filteredLeads]);

  const handleClaim = (lead: Lead) => {
    if (!currentPerson) return;
    updateLead.mutate(
      { id: lead.id, data: { assignee_id: currentPerson.id, stage: pickedUpStage } },
    );
  };

  const handleAssign = (personId: string) => {
    if (!assigning || !personId) return; // the clear button
    updateLead.mutate(
      { id: assigning.id, data: { assignee_id: personId, stage: pickedUpStage } },
      { onSuccess: () => setAssigning(null) },
    );
  };

  const stopSelecting = () => {
    setSelectedIds(new Set());
    setSelectMode(false);
  };

  // De leads die naar de koelkast gaan: eerst wie en waarom, voor allemaal
  // hetzelfde.
  const [naarKoelkast, setNaarKoelkast] = useState<string[] | null>(null);

  const handleBatchClaim = async () => {
    if (!currentPerson) return;
    const ids = [...selectedIds];
    const results = await Promise.allSettled(
      ids.map((id) =>
        updateLead.mutateAsync(
          { id, data: { assignee_id: currentPerson.id, stage: pickedUpStage } },
        ),
      ),
    );
    const failedIds = ids.filter((_, i) => results[i].status === 'rejected');
    setSelectedIds(new Set(failedIds));
    if (failedIds.length === 0) setSelectMode(false);
  };

  const zetInKoelkast = async (ids: string[], stilstand: Stilstand) => {
    const results = await Promise.allSettled(
      ids.map((id) => moveLead.mutateAsync({ id, stage: LeadStage.KOELKAST, stilstand })),
    );
    // Wat lukte gaat uit de selectie; wat faalde blijft staan.
    const gelukt = new Set(ids.filter((_, i) => results[i].status === 'fulfilled'));
    setSelectedIds((prev) => new Set([...prev].filter((id) => !gelukt.has(id))));
    if (gelukt.size === ids.length) setSelectMode(false);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAll = () => setSelectedIds(new Set(filteredLeads.map((l) => l.id)));

  const personOptions = useMemo(
    () =>
      (people ?? [])
        .filter((p) => p.is_active && p.id !== currentPerson?.id)
        .sort((a, b) => a.naam.localeCompare(b.naam))
        .map((p) => ({ value: p.id, label: p.naam })),
    [people, currentPerson],
  );

  if (isLoading) {
    return <LoadingSpinner padding="32" />;
  }
  if (isError && !leads) return <LoadError what="De leads" onRetry={() => void refetch()} />;

  if (filteredLeads.length === 0 && leads?.length) {
    return (
      <EmptyState icon="magnifier" title="Geen leads gevonden" description="Pas je zoekopdracht aan." />
    );
  }

  if (filteredLeads.length === 0) {
    return (
      <EmptyState
        icon="inbox"
        title="Geen nieuwe leads"
        description="Alles is opgepakt! Nieuwe leads verschijnen hier automatisch."
      />
    );
  }

  const selecting = selectedIds.size > 0 || selectMode;

  const groupOrder: DateGroup[] = ['vandaag', 'gisteren', 'deze_week', 'ouder'];

  return (
    <nldd-container gap="16">
      <InboxToolbar
        phone={phone}
        total={filteredLeads.length}
        selected={selectedIds.size}
        selecting={selecting}
        canClaim={!!currentPerson}
        onStart={() => (phone ? setSelectMode(true) : selectAll())}
        onSelectAll={selectAll}
        onClaim={handleBatchClaim}
        onKoelkast={() => setNaarKoelkast([...selectedIds])}
        onStop={stopSelecting}
      />

      {groupOrder.map((group) => {
        const items = grouped[group];
        if (items.length === 0) return null;

        return (
          <nldd-container key={group} gap="8">
            <nldd-title size="display-6">
              <h3>{DATE_GROUP_LABELS[group]}</h3>
            </nldd-title>

            <InDelen rows={items} wat="leads">
              {(shown) => (
                <nldd-list appearance="box-base" accessible-label={`Leads: ${DATE_GROUP_LABELS[group]}`}>
                  {shown.map((lead) => (
                    <LeadInboxRow
                      key={lead.id}
                      lead={lead}
                      selected={selectedIds.has(lead.id)}
                      onToggleSelect={() => toggleSelect(lead.id)}
                      onOpen={() => openLeadDetail(lead.id)}
                      onClaim={() => handleClaim(lead)}
                      canClaim={!!currentPerson}
                      phone={phone}
                      selecting={selecting}
                      onAssign={() => setAssigning(lead)}
                      onKoelkast={() => setNaarKoelkast([lead.id])}
                    />
                  ))}
                </nldd-list>
              )}
            </InDelen>
          </nldd-container>
        );
      })}
      <Modal open={!!assigning} onClose={() => setAssigning(null)} title="Toewijzen" entityLabel={assigning?.title} size="sm">
        <CreatableSelect
          label="Wie pakt deze lead op?"
          value=""
          onChange={handleAssign}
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
              ? (filteredLeads.find((l) => l.id === naarKoelkast[0])?.title ?? '1 lead')
              : `${naarKoelkast.length} leads`
          }
          onOpslaan={(stilstand) => zetInKoelkast(naarKoelkast, stilstand)}
          onClose={() => setNaarKoelkast(null)}
        />
      )}
    </nldd-container>
  );
}

interface InboxToolbarProps {
  phone: boolean;
  total: number;
  selected: number;
  selecting: boolean;
  canClaim: boolean;
  onStart: () => void;
  onSelectAll: () => void;
  onClaim: () => void;
  onKoelkast: () => void;
  onStop: () => void;
}

/**
 * One bar above the list, always there: it counts the leads, and while
 * selecting it holds what you can do with them. The list never moves when the
 * first one is selected.
 */
function InboxToolbar({ phone, total, selected, selecting, canClaim, onStart, onSelectAll, onClaim, onKoelkast, onStop }: InboxToolbarProps) {
  if (!selecting) {
    return (
      <nldd-toolbar accessible-label="Leads selecteren">
        <nldd-toolbar-title slot="start" text={total === 1 ? '1 lead' : `${total} leads`} />
        <ToolbarAction key="start" priority={1} variant="neutral-transparent" text={phone ? 'Selecteren' : 'Alles selecteren'} onSelect={onStart} />
      </nldd-toolbar>
    );
  }
  return (
    <nldd-toolbar accessible-label="Geselecteerde leads">
      <nldd-toolbar-title slot="start" text={`${selected} geselecteerd`} />
      {selected === 0 ? (
        <ToolbarAction key="all" priority={2} variant="secondary" text="Alles selecteren" onSelect={onSelectAll} />
      ) : (
        <>
          <ToolbarAction key="claim" priority={3} variant="primary" text="Oppakken" onSelect={onClaim} disabled={!canClaim} />
          <ToolbarAction key="koelkast" priority={2} variant="secondary" text="Koelkast" icon="snowflake" onSelect={onKoelkast} />
          {selected < total && (
            <ToolbarAction key="rest" priority={0} variant="secondary" text="Alles selecteren" onSelect={onSelectAll} />
          )}
        </>
      )}
      <ToolbarAction key="stop" priority={4} variant="neutral-transparent" text="Klaar" onSelect={onStop} />
    </nldd-toolbar>
  );
}

interface LeadInboxRowProps {
  lead: Lead;
  phone: boolean;
  selecting: boolean;
  selected: boolean;
  onToggleSelect: () => void;
  onOpen: () => void;
  onClaim: () => void;
  canClaim: boolean;
  onAssign: () => void;
  onKoelkast: () => void;
}

/** Where the lead comes from and when, on one line above its title. */
function leadContext(lead: Lead): string {
  const parts = [
    lead.organisatie_eenheid?.naam ?? lead.organization,
    lead.brought_by && `via ${lead.brought_by.naam}`,
    timeAgo(lead.created_at),
  ];
  return cellText(parts.filter(Boolean).join(' · '));
}

/** What there is to know under the title, besides the description. */
function leadDetails(lead: Lead): string {
  const others = lead.contact_names.length - 1;
  const parts = [
    lead.contact_names.length > 0 && `Contact ${lead.contact_names[0]}${others > 0 ? ` +${others}` : ''}`,
    lead.next_action_date && `Actie ${formatDateShort(lead.next_action_date)}`,
    lead.attachment_count > 0 && (lead.attachment_count === 1 ? '1 bijlage' : `${lead.attachment_count} bijlagen`),
  ];
  return parts.filter(Boolean).join(' · ');
}

/**
 * One inbox row. Tapping it opens the lead; everything else is behind the
 * button with the dots, with Oppakken on the row itself where there is room.
 * While selecting on a phone the whole row is the checkbox.
 */
function LeadInboxRow({ lead, phone, selecting, selected, onToggleSelect, onOpen, onClaim, canClaim, onAssign, onKoelkast }: LeadInboxRowProps) {
  const rowRef = useRef<HTMLElement>(null);
  const checkboxRef = useRef<HTMLElement>(null);
  const openRef = useRef<HTMLElement>(null);
  const claimRef = useRef<HTMLElement>(null);

  const rowIsCheckbox = phone && selecting;
  useNlddEvent(rowRef, 'change', rowIsCheckbox ? onToggleSelect : undefined);
  useNlddEvent(checkboxRef, 'change', onToggleSelect);
  const prepare = usePrepareLead();
  useIntent(openRef, () => prepare(lead.id));
  useNlddEvent(openRef, 'click', onOpen);
  useNlddEvent(claimRef, 'click', onClaim);

  const description = lead.description ? kort(richTextToPlain(lead.description)) : '';
  const details = leadDetails(lead);
  const checkbox = (
    <nldd-cell>
      <nldd-checkbox decorative checked={orUndef(selected)} />
    </nldd-cell>
  );
  const summary = (
    <nldd-text-cell overline={leadContext(lead)} text={`**${cellText(lead.title)}**`}>
      {(description || details || lead.tags.length > 0) && (
        <p slot="supporting-text">
          {[details, description].filter(Boolean).join(' · ')}
          {lead.tags.slice(0, 4).map((tag) => (
            <Fragment key={tag}> <nldd-tag text={tag} color="neutral" size="sm" /></Fragment>
          ))}
          {lead.tags.length > 4 && ` +${lead.tags.length - 4}`}
        </p>
      )}
    </nldd-text-cell>
  );

  if (rowIsCheckbox) {
    return (
      <nldd-list-item key="select" ref={rowRef} checkbox checked={orUndef(selected)} selected={orUndef(selected)}>
        {checkbox}
        <nldd-spacer-cell size="12" />
        {summary}
      </nldd-list-item>
    );
  }

  const claim: MenuAction = { text: 'Zelf oppakken', icon: 'check-mark', onSelect: onClaim, disabled: !canClaim };
  return (
    <nldd-list-item key="open" selected={orUndef(selected)}>
      {!phone && (
        <nldd-list-item-segment ref={checkboxRef} checkbox checked={orUndef(selected)} accessible-label={`Selecteer ${lead.title}`}>
          {checkbox}
        </nldd-list-item-segment>
      )}
      <nldd-list-item-segment ref={openRef} button width="full">
        {summary}
      </nldd-list-item-segment>
      {!phone && (
        <nldd-list-item-segment ref={claimRef} button disabled={orUndef(!canClaim)} accessible-label={`Oppakken: ${lead.title}`}>
          <nldd-text-cell width="fit-content" text="Oppakken" />
        </nldd-list-item-segment>
      )}
      <RowActions
        rowName={lead.title}
        actions={[
          ...(phone ? [claim] : []),
          { text: 'Toewijzen aan iemand', icon: 'person-badge-plus', onSelect: onAssign },
          { text: 'Naar koelkast', icon: 'snowflake', onSelect: onKoelkast },
          ...(phone ? [{ text: 'Selecteren', icon: 'check-list', onSelect: onToggleSelect }] : []),
        ]}
      />
    </nldd-list-item>
  );
}
