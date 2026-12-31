import { usePhoneAction } from '@/hooks/usePhoneAction';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FilterPanel } from '@/components/common/FilterPanel';
import { Input } from '@/components/common/Input';
import { ViewToggle } from '@/components/common/ViewToggle';
import type { ViewToggleOption } from '@/components/common/ViewToggle';
import { CreatableSelect, type SelectOption } from '@/components/common/CreatableSelect';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useDebounce } from '@/hooks/useDebounce';
import { usePeople } from '@/hooks/usePeople';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { LeadKanbanBoard } from '@/components/leads/LeadKanbanBoard';
import { LeadListView } from '@/components/leads/LeadListView';
import { LeadGraphView } from '@/components/leads/LeadGraphView';
import { LeadTimelineView } from '@/components/leads/LeadTimelineView';
import { LeadInboxView } from '@/components/leads/LeadInboxView';
import { LeadIntakeDialog } from '@/components/leads/LeadIntakeDialog';
import { useLeadColumns } from '@/hooks/useLeadColumns';
import { formatFunctie } from '@/types';
import { useGlobalFileDropContext } from '@/hooks/useGlobalFileDropContext';
import { PageToolbar } from '@/components/common/PageToolbar';
import { NlddButton } from '@/components/nldd/NlddButton';

type LeadViewMode = 'inbox' | 'kanban' | 'list' | 'graph' | 'timeline';

// String icon names: the icon-only toggle draws them through the item's own
// `icon` attribute and uses the label as tooltip and accessible name.
const VIEW_OPTIONS: ViewToggleOption<LeadViewMode>[] = [
  { value: 'inbox', label: 'Inbox', icon: 'inbox' },
  { value: 'kanban', label: 'Bord', icon: 'columns-3' },
  { value: 'list', label: 'Lijst', icon: 'square-grid-2x2' },
  { value: 'timeline', label: 'Tijdlijn', icon: 'clock' },
  { value: 'graph', label: 'Netwerk', icon: 'git-fork' },
];

const VIEW_MODES: readonly LeadViewMode[] = ['inbox', 'kanban', 'list', 'graph', 'timeline'];

const NEXT_ACTION_OPTIONS: SelectOption[] = [
  { value: '', label: 'Alle acties' },
  { value: 'overdue', label: 'Achterstallig' },
  { value: 'today', label: 'Vandaag' },
  { value: 'this_week', label: 'Deze week' },
];

/** The leads search field: `nldd-search-field` with its `input` event bridged to React. */
function LeadsSearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));
  return (
    <nldd-search-field
      ref={ref}
      value={value}
      placeholder="Zoek in leads..."
      accessible-label="Zoek in leads"
    />
  );
}

/**
 * The "Leads" tab of an initiatief: the funnel in five views, with the
 * filters that apply to the current one. This was the leads page, minus the
 * row of initiatief pills: the initiatief is fixed by the page it sits on.
 */
export function InitiatiefLeads({ initiatiefId }: { initiatiefId: string }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const viewParam = searchParams.get('view') as LeadViewMode | null;
  const viewMode: LeadViewMode = viewParam && VIEW_MODES.includes(viewParam) ? viewParam : 'inbox';

  const phone = useIsPhone();
  const [showIntake, setShowIntake] = useState(false);
  const { subscribe } = useGlobalFileDropContext();
  usePhoneAction('Nieuwe lead', () => setShowIntake(true));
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

  // Only the filters this view has: another one may still hold a value.
  const activeFilterCount = [
    supportsAssignee && filterAssignee,
    supportsTag && filterTag,
    supportsNextAction && nextActionFilter,
    supportsStage && filterStage,
  ].filter(Boolean).length;

  const clearFilters = () => {
    setFilterAssignee('');
    setFilterTag('');
    setNextActionFilter('');
    setFilterStage('');
  };

  const filters = (
    <>
      {supportsAssignee && (
        <nldd-container width={phone ? 'full' : '176px'}>
          <CreatableSelect
            value={filterAssignee}
            onChange={setFilterAssignee}
            options={[
              { value: '', label: 'Alle personen' },
              ...(currentPerson
                ? [{ value: currentPerson.id, label: `Mijn leads (${currentPerson.naam})` }]
                : []),
              ...(people
                ?.filter((p) => p.is_active && p.id !== currentPerson?.id)
                .map((p) => ({ value: p.id, label: p.naam, description: formatFunctie(p.functie) })) ?? []),
            ]}
            placeholder="Alle personen"
            onClear={filterAssignee ? () => setFilterAssignee('') : undefined}
          />
        </nldd-container>
      )}

      {supportsTag && (
        <nldd-container layout="row" gap="4" width={phone ? 'full' : '160px'} vertical-alignment="center">
          <nldd-container width="full">
            <Input
              value={filterTag}
              onChange={(e) => setFilterTag(e.target.value)}
              placeholder="Filter op tag"
            />
          </nldd-container>
          {filterTag && (
            <NlddIconButton
              icon="close"
              accessibleLabel="Tag-filter wissen"
              variant="neutral-transparent"
              size="sm"
              onClick={() => setFilterTag('')}
            />
          )}
        </nldd-container>
      )}

      {supportsNextAction && (
        <nldd-container width={phone ? 'full' : '144px'}>
          <CreatableSelect
            value={nextActionFilter}
            onChange={setNextActionFilter}
            options={NEXT_ACTION_OPTIONS}
            placeholder="Alle acties"
            searchable={false}
            onClear={nextActionFilter ? () => setNextActionFilter('') : undefined}
          />
        </nldd-container>
      )}

      {supportsStage && (
        <nldd-container width={phone ? 'full' : '144px'}>
          <CreatableSelect
            value={filterStage}
            onChange={setFilterStage}
            options={stageOptions}
            placeholder="Alle fases"
            searchable={false}
            onClear={filterStage ? () => setFilterStage('') : undefined}
          />
        </nldd-container>
      )}

      {activeFilterCount > 0 && (
        <NlddButton variant="neutral-transparent" size="sm" onClick={clearFilters} text="Wissen" />
      )}
    </>
  );

  return (
    <nldd-container gap="16">
      {phone ? (
        // No toolbar on a phone: search is fluid and would be the first to go
        // into the overflow menu, where a search field cannot work.
        <nldd-container gap="8">
          <nldd-container layout="row" gap="8" vertical-alignment="center">
            <nldd-container grow width="0">
              <LeadsSearchField value={searchInput} onChange={setSearchInput} />
            </nldd-container>
            <ViewToggle value={viewMode} onChange={setViewMode} options={VIEW_OPTIONS} size="md" />
          </nldd-container>
          {viewMode !== 'inbox' && <FilterPanel activeCount={activeFilterCount}>{filters}</FilterPanel>}
        </nldd-container>
      ) : (
        <PageToolbar
          actions={
            <>
              <ViewToggle value={viewMode} onChange={setViewMode} options={VIEW_OPTIONS} size="md" />
              <NlddButton startIcon="plus" onClick={() => setShowIntake(true)} text="Nieuwe lead" />
            </>
          }
        >
          <nldd-container width="208px">
            <LeadsSearchField value={searchInput} onChange={setSearchInput} />
          </nldd-container>

          {filters}
        </PageToolbar>
      )}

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
