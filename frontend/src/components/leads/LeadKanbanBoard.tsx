import { useState, useMemo, useRef } from 'react';
import type { NLDDMoveEventDetail } from '@nldd/design-system/kanban';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { MeerTonen } from '@/components/common/MeerTonen';
import { LoadError } from '@/components/common/LoadError';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useFocusNaVerplaatsen, useNlddEvent } from '@/components/nldd/events';
import { LeadCard } from './LeadCard';
import { LeadMetricsBar } from './LeadMetricsBar';
import { LeadIntakeDialog } from './LeadIntakeDialog';
import { LeadStilstandModal } from './LeadStilstandModal';
import { LeadVolgtCasusModal } from './LeadVolgtCasusModal';
import { isStilstand, type StilstandSoort } from '@/components/common/stilstand';
import { useLeads, useMoveLead, useReorderLeads } from '@/hooks/useLeads';
import { SCREEN_OF_CARDS, useFirstRows } from '@/hooks/useFirstRows';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import { useInitiatieven } from '@/hooks/useInitiatieven';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { LeadStage, type Lead, type LeadColumn, type LeadFilters } from '@/types';
import { leadColumnTagColor } from './stageColors';
import { leadMatchesSearch } from '@/utils/leadSearch';

interface LeadKanbanBoardProps {
  searchQuery?: string;
  initiatiefId: string;
  assigneeId?: string;
  tag?: string;
  nextActionFilter?: string;
  stageFilter?: string;
}

export function LeadKanbanBoard({
  searchQuery = '',
  initiatiefId,
  assigneeId,
  tag,
  nextActionFilter,
  stageFilter,
}: LeadKanbanBoardProps) {
  const filters: LeadFilters = {};
  if (initiatiefId) filters.initiatief_id = initiatiefId;
  if (assigneeId) filters.assignee_id = assigneeId;
  if (tag) filters.tag = tag;
  if (nextActionFilter) filters.next_action_filter = nextActionFilter;
  if (stageFilter) filters.stage = stageFilter;

  const { data: leads, isLoading, isError, refetch } = useLeads(
    Object.keys(filters).length > 0 ? filters : undefined,
  );
  const { columns, isLoading: columnsLoading } = useLeadColumns(initiatiefId);
  const { data: initiatieven } = useInitiatieven();
  const casussenAan = !!initiatieven?.find((i) => i.id === initiatiefId)?.casussen_enabled;
  const moveLead = useMoveLead();
  const reorderLeads = useReorderLeads();
  const { openLeadDetail } = useLeadDetail();
  const [showIntake, setShowIntake] = useState(false);
  // Een lead met een casus, of zonder casus naar Done: uitleg in plaats van
  // verplaatsen.
  const [volgtCasus, setVolgtCasus] = useState<Lead | null>(null);
  // Naar Koelkast of Afgewezen: eerst wie en waarom.
  const [stilzetten, setStilzetten] = useState<{ lead: Lead; soort: StilstandSoort; index: number } | null>(null);

  const allLeads = useMemo(() => leads ?? [], [leads]);
  const filteredLeads = useMemo(() => {
    return allLeads.filter((l) => leadMatchesSearch(l, searchQuery));
  }, [allLeads, searchQuery]);

  const visibleColumns = useMemo<LeadColumn[]>(
    () =>
      [...columns]
        .sort((a, b) => a.sort_order - b.sort_order)
        .filter((c) => !stageFilter || c.slug === stageFilter),
    [columns, stageFilter],
  );

  const leadsByStage = useMemo(() => {
    const map: Record<string, Lead[]> = {};
    for (const col of visibleColumns) {
      map[col.slug] = filteredLeads
        .filter((l) => l.stage === col.slug)
        .sort((a, b) => a.sort_order - b.sort_order);
    }
    return map;
  }, [filteredLeads, visibleColumns]);

  const reorderWithinStage = (
    targetSlug: string,
    leadId: string,
    targetIndex: number,
  ) => {
    const current = leadsByStage[targetSlug] ?? [];
    const without = current.filter((l) => l.id !== leadId);
    const clampedIndex = Math.max(0, Math.min(targetIndex, without.length));
    const newOrder = [
      ...without.slice(0, clampedIndex).map((l) => l.id),
      leadId,
      ...without.slice(clampedIndex).map((l) => l.id),
    ];
    reorderLeads.mutate({ leadIds: newOrder, stage: targetSlug });
  };

  /** Een volgnummer tussen de kaarten waar hij tussen valt. */
  const plekOp = (slug: string, index: number) => {
    const kolom = leadsByStage[slug] ?? [];
    const voor = kolom[index - 1]?.sort_order;
    const na = kolom[index]?.sort_order;
    if (voor === undefined) return (na ?? 0) - 1;
    return na === undefined ? voor + 1 : (voor + na) / 2;
  };

  const performDrop = (
    leadId: string,
    targetSlug: string,
    targetIndex: number,
  ) => {
    const lead = allLeads.find((l) => l.id === leadId);
    if (!lead) return;

    if (lead.stage === targetSlug) {
      reorderWithinStage(targetSlug, leadId, targetIndex);
      return;
    }

    if (lead.casus_id || (casussenAan && targetSlug === LeadStage.DONE)) {
      setVolgtCasus(lead);
      return;
    }
    if (isStilstand(targetSlug)) {
      setStilzetten({ lead, soort: targetSlug, index: targetIndex });
      return;
    }

    moveLead.mutate(
      { id: leadId, stage: targetSlug, plek: plekOp(targetSlug, targetIndex) },
      {
        onSuccess: () => {
          reorderWithinStage(targetSlug, leadId, targetIndex);
        },
      },
    );
  };

  if (isLoading || columnsLoading) {
    return <LoadingSpinner padding="32" />;
  }
  if (isError && !leads) return <LoadError what="De leads" onRetry={() => void refetch()} />;

  return (
    <nldd-container gap="16">
      <LeadMetricsBar initiatiefId={initiatiefId || undefined} perFase={false} />

      <LeadBord
        columns={visibleColumns}
        leadsByStage={leadsByStage}
        onMove={performDrop}
        onOpen={openLeadDetail}
        onNieuw={() => setShowIntake(true)}
      />

      <LeadVolgtCasusModal lead={volgtCasus} onClose={() => setVolgtCasus(null)} />
      {stilzetten && (
        <LeadStilstandModal
          soort={stilzetten.soort}
          naam={stilzetten.lead.title}
          onOpslaan={async (stilstand) => {
            const { lead, soort, index } = stilzetten;
            await moveLead.mutateAsync({ id: lead.id, stage: soort, stilstand });
            reorderWithinStage(soort, lead.id, index);
          }}
          onClose={() => setStilzetten(null)}
        />
      )}

      <LeadIntakeDialog
        open={showIntake}
        onClose={() => setShowIntake(false)}
        defaultInitiatiefId={initiatiefId}
      />
    </nldd-container>
  );
}

interface LeadBordProps {
  columns: LeadColumn[];
  leadsByStage: Record<string, Lead[]>;
  onMove: (leadId: string, slug: string, index: number) => void;
  onOpen: (leadId: string) => void;
  onNieuw: () => void;
}

/**
 * Het bord zelf. `nldd-kanban` meldt met `move` waar een kaart heen gaat, met
 * de muis, met een vinger of met Alt en de pijltjes; het verplaatst niets. De
 * index telt de kaart zelf niet mee, net als `reorderWithinStage`.
 */
function LeadBord({ columns, leadsByStage, onMove, onOpen, onNieuw }: LeadBordProps) {
  const ref = useRef<HTMLElement>(null);
  const houdFocus = useFocusNaVerplaatsen(ref);
  useNlddEvent(ref, 'move', (event) => {
    const { item, toColumn, toIndex } = (event as CustomEvent<NLDDMoveEventDetail>).detail;
    const id = item.dataset.leadId;
    if (!id) return;
    houdFocus(item, `[data-lead-id="${id}"]`, toColumn);
    onMove(id, toColumn, toIndex);
  });

  return (
    <nldd-kanban ref={ref} accessible-label="Leads per fase">
      {columns.map((col) => (
        <LeadKolom key={col.id} kolom={col} leads={leadsByStage[col.slug] ?? []} onOpen={onOpen} onNieuw={onNieuw} />
      ))}
    </nldd-kanban>
  );
}

function LeadKolom({ kolom, leads, onOpen, onNieuw }: { kolom: LeadColumn; leads: Lead[] } & Pick<LeadBordProps, 'onOpen' | 'onNieuw'>) {
  // Altijd de eerste van de kolom, dus de index van `move` blijft kloppen.
  const { shown, hasMore, auto, showMore } = useFirstRows(leads, SCREEN_OF_CARDS);
  return (
    <nldd-kanban-column value={kolom.slug} text={kolom.name}>
      <nldd-container slot="header" layout="row" gap="8" vertical-alignment="center">
        <nldd-tag text={kolom.name} color={leadColumnTagColor(kolom.color)} size="sm" />
        <nldd-text size="xs" color="secondary"><p>{leads.length}</p></nldd-text>
      </nldd-container>
      {shown.map((lead) => (
        <LeadCard key={lead.id} lead={lead} onClick={() => onOpen(lead.id)} />
      ))}
      <nldd-container slot="footer" gap="8">
        {leads.length === 0 && (
          <nldd-text size="xs" color="secondary" horizontal-alignment="center">
            <p>Sleep leads hierheen</p>
          </nldd-text>
        )}
        {hasMore && <MeerTonen zichtbaar={shown.length} totaal={leads.length} wat="leads" auto={auto} onMeer={showMore} />}
        <NlddButton
          text="Nieuwe lead"
          startIcon="plus"
          variant="neutral-transparent"
          size="sm"
          onClick={onNieuw}
          width="full"
        />
      </nldd-container>
    </nldd-kanban-column>
  );
}
