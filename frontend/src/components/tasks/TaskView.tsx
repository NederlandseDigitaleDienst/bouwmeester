import { useState, useMemo, useCallback, useDeferredValue } from 'react';
import { usePermissions } from '@/hooks/usePermissions';
import { ViewToggle } from '@/components/common/ViewToggle';
import type { ViewToggleOption } from '@/components/common/ViewToggle';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { TaskList, type TaskSort } from './TaskList';
import { EmptyState } from '@/components/common/EmptyState';
import { LijstLeeg } from '@/components/common/LijstLeeg';
import { SortMenu } from '@/components/common/SortMenu';
import type { SortKeuze } from '@/utils/sorteer';
import { TaskBoard } from './TaskBoard';
import { TaskPersonalView } from './TaskPersonalView';
import { TaskCreateForm } from './TaskCreateForm';
import { usePeople } from '@/hooks/usePeople';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useTaskDetail } from '@/contexts/TaskDetailContext';
import {
  TaskStatus,
  TaskPriority,
  TASK_STATUS_LABELS,
  TASK_PRIORITY_LABELS,
  formatOrganisatieType,
  formatFunctie,
} from '@/types';
import type { Task } from '@/types';
import { isClosedTask, isTaskOverdue } from '@/utils/taskStatus';
import type { SelectOption } from '@/components/common/CreatableSelect';
import { ChoiceGroup } from '@/components/common/FilterOptions';
import { FilterSlot, MAX_ROWS, WIDE_FILTER } from '@/components/common/FilterSelect';
import { PageToolbar } from '@/components/common/PageToolbar';
import { activeValue } from '@/utils/activeFilters';
import { useIsCompact } from '@/hooks/useMediaQuery';

type ViewMode = 'list' | 'board' | 'personal';

const VIEW_OPTIONS: ViewToggleOption<ViewMode>[] = [
  { value: 'list', label: 'Lijst', icon: 'bullet-list' },
  { value: 'board', label: 'Bord', icon: 'columns-3' },
  { value: 'personal', label: 'Op deadline', icon: 'calendar' },
];

const SORT_OPTIONS: SortKeuze<TaskSort>[] = [
  { value: '', label: 'Op status' },
  { value: 'due_date', label: 'Deadline' },
  { value: 'created_at', label: 'Aangemaakt' },
  { value: 'updated_at', label: 'Laatst gewijzigd' },
  { value: 'title', label: 'Titel' },
];

const VIEW_STORAGE_KEY = 'tasks-view-mode';
const MY_TASKS_SENTINEL = '__me__';

function getStoredView(): ViewMode {
  try {
    const stored = localStorage.getItem(VIEW_STORAGE_KEY);
    if (stored === 'board' || stored === 'personal') return stored;
  } catch {
    // localStorage unavailable (e.g. private browsing).
  }
  return 'list';
}

/** Two choices that are not a status of their own. */
const NOT_DONE = '__not_done__';
const OVERDUE = '__overdue__';

function matchesStatus(task: Task, filter: string): boolean {
  if (!filter) return true;
  if (filter === NOT_DONE) return !isClosedTask(task);
  if (filter === OVERDUE) return isTaskOverdue(task);
  return task.status === filter;
}

const statusOptions: SelectOption[] = [
  { value: '', label: 'Alle statussen' },
  { value: NOT_DONE, label: 'Nog niet afgerond' },
  { value: OVERDUE, label: 'Te laat' },
  ...Object.values(TaskStatus).map((s) => ({
    value: s,
    label: TASK_STATUS_LABELS[s],
  })),
];

const priorityOptions: SelectOption[] = [
  { value: '', label: 'Alle prioriteiten' },
  ...Object.values(TaskPriority).map((p) => ({
    value: p,
    label: TASK_PRIORITY_LABELS[p],
  })),
];

interface TaskViewProps {
  tasks: Task[];
  /** Pre-set node_id when creating a new task from within a node */
  defaultNodeId?: string;
  /** Title of that node, for the way back from a task. The list then stands in its window. */
  parentLabel?: string;
  /** These are all mine: starts with what is not done, or past its deadline, and what is late stands first. */
  own?: 'open' | 'te-laat';
}

interface TaskFilter {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** The first option is the one for no choice. */
  options: SelectOption[];
  searchable: boolean;
}

function FilterField({ filter, withLabel = false }: { filter: TaskFilter; withLabel?: boolean }) {
  return (
    <CreatableSelect
      {...(withLabel ? { label: filter.label, hideOptional: true } : {})}
      value={filter.value}
      onChange={filter.onChange}
      options={filter.options}
      placeholder={filter.options[0].label}
      searchable={filter.searchable}
    />
  );
}

export function TaskView({ tasks, defaultNodeId, parentLabel, own }: TaskViewProps) {
  const { hasPermission } = usePermissions();
  const [showCreateForm, setShowCreateForm] = useState(false);
  const compact = useIsCompact();
  const [viewMode, setViewMode] = useState<ViewMode>(getStoredView);
  const { openTaskDetail } = useTaskDetail();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(own === 'open' ? NOT_DONE : own === 'te-laat' ? OVERDUE : '');
  const [priorityFilter, setPriorityFilter] = useState<string>('');
  const [personFilter, setPersonFilter] = useState<string>('');
  const [sortBy, setSortBy] = useState<TaskSort>(own ? 'due_date' : '');
  const [eenheidFilter, setEenheidFilter] = useState<string>('');

  const { data: people } = usePeople();
  const { data: eenheden } = useOrganisatieFlat();
  const { currentPerson } = useCurrentPerson();

  // Made among my own tasks it is mine, or it would be gone from this list at once.
  const myId = currentPerson?.id;
  const onMyName = useMemo(() => (own && myId ? [myId] : undefined), [own, myId]);

  const personOptions: SelectOption[] = useMemo(() => [
    { value: '', label: 'Alle verantwoordelijken' },
    ...(currentPerson
      ? [{
          value: MY_TASKS_SENTINEL,
          label: `Mijn taken (${currentPerson.naam})`,
        }]
      : []),
    ...(people ?? []).map((p) => ({
      value: p.id,
      label: p.naam,
      description: formatFunctie(p.functie),
    })),
  ], [people, currentPerson]);

  const eenheidOptions: SelectOption[] = useMemo(() => [
    { value: '', label: 'Alle eenheden' },
    ...(eenheden ?? []).map((e) => ({
      value: e.id,
      label: e.naam,
      description: formatOrganisatieType(e.type),
    })),
  ], [eenheden]);

  const handleViewChange = (mode: ViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, mode);
    } catch {
      // localStorage unavailable (e.g. private browsing).
    }
  };

  const handleTaskClick = useCallback((task: Task) => {
    openTaskDetail(task.id, parentLabel);
  }, [openTaskDetail, parentLabel]);

  // The letter is on screen first, the list follows.
  const query = useDeferredValue(search).trim().toLowerCase();
  const filteredTasks = useMemo(() => {
    const effectivePersonId = personFilter === MY_TASKS_SENTINEL
      ? currentPerson?.id ?? null
      : personFilter || null;
    return tasks.filter((task) => {
      if (query && !`${task.title}\n${task.assignee?.naam ?? ''}`.toLowerCase().includes(query)) return false;
      if (!matchesStatus(task, statusFilter)) return false;
      if (priorityFilter && task.priority !== priorityFilter) return false;
      if (effectivePersonId && task.assignee_id !== effectivePersonId) return false;
      if (eenheidFilter && task.organisatie_eenheid_id !== eenheidFilter) return false;
      return true;
    });
  }, [tasks, query, statusFilter, priorityFilter, personFilter, eenheidFilter, currentPerson]);

  const filters: TaskFilter[] = [
    { label: 'Status', value: statusFilter, onChange: setStatusFilter, options: statusOptions, searchable: false },
    ...(own ? [] : [{ label: 'Verantwoordelijke', value: personFilter, onChange: setPersonFilter, options: personOptions, searchable: true }]),
    { label: 'Prioriteit', value: priorityFilter, onChange: setPriorityFilter, options: priorityOptions, searchable: false },
    { label: 'Eenheid', value: eenheidFilter, onChange: setEenheidFilter, options: eenheidOptions, searchable: true },
  ];

  return (
    <nldd-container gap="24" sm-gap="16">
      <PageToolbar
        inWindow={!!defaultNodeId}
        search={{ value: search, onChange: setSearch, label: 'Zoek in taken' }}
        filters={filters.map((f) => (
          <FilterSlot key={f.label} width={f.label === 'Verantwoordelijke' ? WIDE_FILTER : undefined}>
            {compact && !f.searchable && f.options.length <= MAX_ROWS ? (
              <ChoiceGroup title={f.label} value={f.value} onChange={f.onChange} options={f.options} />
            ) : (
              <FilterField filter={f} withLabel={compact} />
            )}
          </FilterSlot>
        ))}
        // "Mijn taken" is no option, and narrows nothing, while nobody is picked.
        active={filters.filter((f) => f.options.some((o) => o.value === f.value)).flatMap((f) => activeValue(f.label, f.value, f.onChange, f.options))}
        found={filteredTasks.length === 1 ? '1 taak' : `${filteredTasks.length} taken`}
        sort={viewMode === 'list' && <SortMenu value={sortBy} onChange={setSortBy} options={SORT_OPTIONS} />}
        view={<ViewToggle value={viewMode} onChange={handleViewChange} options={VIEW_OPTIONS} />}
        add={hasPermission('task:create') && { text: 'Nieuwe taak', onClick: () => setShowCreateForm(true) }}
      />

      {/* Het bord blijft ook leeg staan: daar zie je welke statussen er zijn. */}
      {filteredTasks.length === 0 && viewMode !== 'board' ? (
        own && !query && !priorityFilter && !eenheidFilter && statusFilter === (own === 'open' ? NOT_DONE : OVERDUE) ? (
          <EmptyState icon="check-list" title={own === 'open' ? 'Je hebt geen open taken' : 'Je hebt geen taken die te laat zijn'} />
        ) : <LijstLeeg
          wat="taken"
          icon="check-list"
          gefilterd={tasks.length > 0}
          uitleg={hasPermission('task:create') ? 'Maak er een aan met Nieuwe taak.' : undefined}
        />
      ) : viewMode === 'list' ? (
        <TaskList tasks={filteredTasks} sortBy={sortBy} onEditTask={handleTaskClick} />
      ) : viewMode === 'board' ? (
        <TaskBoard tasks={filteredTasks} onEditTask={handleTaskClick} />
      ) : (
        <TaskPersonalView tasks={filteredTasks} onEditTask={handleTaskClick} />
      )}

      {/* Create form modal */}
      <TaskCreateForm
        open={showCreateForm}
        onClose={() => setShowCreateForm(false)}
        nodeId={defaultNodeId}
        stakeholderPersonIds={onMyName}
      />
    </nldd-container>
  );
}
