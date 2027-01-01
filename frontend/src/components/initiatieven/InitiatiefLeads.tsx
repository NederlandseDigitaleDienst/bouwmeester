import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Input } from '@/components/common/Input';
import { ViewToggle } from '@/components/common/ViewToggle';
import type { ViewToggleOption } from '@/components/common/ViewToggle';
import { CreatableSelect, type SelectOption } from '@/components/common/CreatableSelect';
import { useIsCompact } from '@/hooks/useMediaQuery';
import { useDebounce } from '@/hooks/useDebounce';
import { usePeople } from '@/hooks/usePeople';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { LeadKanbanBoard } from '@/components/leads/LeadKanbanBoard';
import { LeadListView, type LeadSort } from '@/components/leads/LeadListView';
import { SortMenu } from '@/components/common/SortMenu';
import type { SortKeuze } from '@/utils/sorteer';
import { LeadGraphView } from '@/components/leads/LeadGraphView';
import { LeadTimelineView } from '@/components/leads/LeadTimelineView';
import { LeadInboxView } from '@/components/leads/LeadInboxView';
import { LeadIntakeDialog } from '@/components/leads/LeadIntakeDialog';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import { formatFunctie } from '@/types';
import { useGlobalFileDropContext } from '@/hooks/useGlobalFileDropContext';
import { PageToolbar } from '@/components/common/PageToolbar';
import { FilterSelect, FilterSlot } from '@/components/common/FilterSelect';
import { activeValue } from '@/utils/activeFilters';

type LeadViewMode = 'inbox' | 'kanban' | 'list' | 'graph' | 'timeline';

// String icon names: the icon-only toggle draws them through the item's own
// `icon` attribute and uses the label as tooltip and accessible name.
const VIEW_OPTIONS: ViewToggleOption<LeadViewMode>[] = [
  { value: 'inbox', label: 'Nieuw binnen', icon: 'inbox' },
  { value: 'kanban', label: 'Bord', icon: 'columns-3' },
  { value: 'list', label: 'Lijst', icon: 'bullet-list' },
  { value: 'timeline', label: 'Tijdlijn', icon: 'clock' },
  { value: 'graph', label: 'Netwerk', icon: 'git-fork' },
];

const VIEW_MODES: readonly LeadViewMode[] = ['inbox', 'kanban', 'list', 'graph', 'timeline'];

const SORT_OPTIONS: SortKeuze<LeadSort>[] = [
  { value: '', label: 'Op fase' },
  { value: 'next_action_date', label: 'Actiedatum' },
  { value: 'created_at', label: 'Aangemaakt' },
  { value: 'updated_at', label: 'Laatst gewijzigd' },
  { value: 'title', label: 'Titel' },
];

const NEXT_ACTION_OPTIONS: SelectOption[] = [
  { value: '', label: 'Alle acties' },
  { value: 'overdue', label: 'Te laat' },
  { value: 'today', label: 'Vandaag' },
  { value: 'this_week', label: 'Deze week' },
];

/**
 * The "Leads" tab of an initiatief: the funnel in five views, with the
 * filters that apply to the current one. This was the leads page, minus the
 * row of initiatief pills: the initiatief is fixed by the page it sits on.
 */
export function InitiatiefLeads({ initiatiefId }: { initiatiefId: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get('view') as LeadViewMode | null;
  const viewMode: LeadViewMode = viewParam && VIEW_MODES.includes(viewParam) ? viewParam : 'inbox';

  const compact = useIsCompact();
  const [showIntake, setShowIntake] = useState(false);
  const { subscribe } = useGlobalFileDropContext();
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);

  // Subscribe to global file drops while this tab is mounted
  useEffect(() => {
    return subscribe((files) => {
      setDroppedFiles(files);
      setShowIntake(true);
    });
  }, [subscribe]);

  // Search
  const [searchInput, setSearchInput] = useState('');
  const searchQuery = useDebounce(searchInput, 200);

  // Shared filters
  const [filterAssignee, setFilterAssignee] = useState('');
  const [filterTag, setFilterTag] = useState('');
  const [nextActionFilter, setNextActionFilter] = useState('');
  const [filterStage, setFilterStage] = useState('');
  const [sortBy, setSortBy] = useState<LeadSort>('');

  // The initiatief's own columns, under the names it gave them.
  const { columns } = useLeadColumns(initiatiefId);
  const stageOptions = useMemo<SelectOption[]>(
    () => [
      { value: '', label: 'Alle fases' },
      ...[...columns].sort((a, b) => a.sort_order - b.sort_order).map((c) => ({ value: c.slug, label: c.name })),
    ],
    [columns],
  );

  // People for assignee filter
  const { data: people } = usePeople();
  const { currentPerson } = useCurrentPerson();

  const setViewMode = useCallback(
    (mode: LeadViewMode) => {
      setSearchParams((prev) => {
        if (mode === 'inbox') {
          prev.delete('view');
        } else {
          prev.set('view', mode);
        }
        return prev;
      }, { replace: true });
    },
    [setSearchParams],
  );

  // Filters applicable per view: inbox uses only search; kanban+list support all; timeline lacks tag/next_action; graph only has stage
  const supportsAssignee = viewMode !== 'graph' && viewMode !== 'inbox';
  const supportsTag = viewMode === 'kanban' || viewMode === 'list';
  const supportsNextAction = viewMode === 'kanban' || viewMode === 'list';
  const supportsStage = viewMode !== 'inbox';

  const personOptions: SelectOption[] = [
    { value: '', label: 'Alle verantwoordelijken' },
    ...(currentPerson ? [{ value: currentPerson.id, label: `Mijn leads (${currentPerson.naam})` }] : []),
    ...(people
      ?.filter((p) => p.is_active && p.id !== currentPerson?.id)
      .map((p) => ({ value: p.id, label: p.naam, description: formatFunctie(p.functie) })) ?? []),
  ];

  // Only the filters this view has: another one may still hold a value.
  const activeFilters = [
    ...(supportsStage ? activeValue('Fase', filterStage, setFilterStage, stageOptions) : []),
    ...(supportsAssignee ? activeValue('Verantwoordelijke', filterAssignee, setFilterAssignee, personOptions) : []),
    ...(supportsNextAction ? activeValue('Actie', nextActionFilter, setNextActionFilter, NEXT_ACTION_OPTIONS) : []),
    ...(supportsTag ? activeValue('Tag', filterTag, setFilterTag, []) : []),
  ];

  const filters = supportsStage && (
    <>
      <FilterSelect label="Fase" value={filterStage} onChange={setFilterStage} options={stageOptions} />
      {supportsAssignee && (
        <FilterSlot>
          <CreatableSelect
            {...(compact ? { label: 'Verantwoordelijke', hideOptional: true } : {})}
            value={filterAssignee}
            onChange={setFilterAssignee}
            options={personOptions}
            placeholder="Alle verantwoordelijken"
            onClear={filterAssignee ? () => setFilterAssignee('') : undefined}
          />
        </FilterSlot>
      )}
      {supportsNextAction && (
        <FilterSelect label="Actie" value={nextActionFilter} onChange={setNextActionFilter} options={NEXT_ACTION_OPTIONS} />
      )}
      {supportsTag && (
        <FilterSlot>
          <Input
            {...(compact ? { label: 'Tag', hideOptional: true } : { 'aria-label': 'Filter op tag' })}
            value={filterTag}
            onChange={(e) => setFilterTag(e.target.value)}
            placeholder="Filter op tag"
          />
        </FilterSlot>
      )}
    </>
  );

  return (
    <nldd-container gap="16">
      <PageToolbar
        search={{ value: searchInput, onChange: setSearchInput, label: 'Zoek in leads' }}
        filters={filters}
        active={activeFilters}
        sort={viewMode === 'list' && <SortMenu value={sortBy} onChange={setSortBy} options={SORT_OPTIONS} />}
        view={<ViewToggle value={viewMode} onChange={setViewMode} options={VIEW_OPTIONS} />}
        add={{ text: 'Nieuwe lead', onClick: () => setShowIntake(true) }}
      />

      {viewMode === 'inbox' ? (
        <LeadInboxView searchQuery={searchQuery} initiatiefId={initiatiefId} />
      ) : viewMode === 'kanban' ? (
        <LeadKanbanBoard
          searchQuery={searchQuery}
          initiatiefId={initiatiefId}
          assigneeId={filterAssignee}
          tag={filterTag}
          nextActionFilter={nextActionFilter}
          stageFilter={filterStage}
        />
      ) : viewMode === 'list' ? (
        <LeadListView
          searchQuery={searchQuery}
          initiatiefId={initiatiefId}
          assigneeId={filterAssignee}
          tag={filterTag}
          nextActionFilter={nextActionFilter}
          stageFilter={filterStage}
          sortBy={sortBy}
        />
      ) : viewMode === 'timeline' ? (
        <LeadTimelineView
          searchQuery={searchQuery}
          initiatiefId={initiatiefId}
          assigneeId={filterAssignee}
          stageFilter={filterStage}
        />
      ) : (
        <LeadGraphView searchQuery={searchQuery} initiatiefId={initiatiefId} stageFilter={filterStage} />
      )}

      <LeadIntakeDialog
        open={showIntake}
        onClose={() => { setShowIntake(false); setDroppedFiles([]); }}
        defaultInitiatiefId={initiatiefId}
        initialFiles={droppedFiles.length > 0 ? droppedFiles : undefined}
      />
    </nldd-container>
  );
}
