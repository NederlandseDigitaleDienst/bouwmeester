import { usePhoneAction } from '@/hooks/usePhoneAction';
import { useState, useMemo, useCallback, useRef } from 'react';
import { usePermissions } from '@/hooks/usePermissions';
import { ViewToggle } from '@/components/common/ViewToggle';
import type { ViewToggleOption } from '@/components/common/ViewToggle';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { TaskList } from './TaskList';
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
import { FilterPanel } from '@/components/common/FilterPanel';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useNlddEvent } from '@/components/nldd/events';
import { useIsPhone } from '@/hooks/useMediaQuery';

type ViewMode = 'list' | 'board' | 'personal';

const VIEW_OPTIONS: ViewToggleOption<ViewMode>[] = [
  { value: 'list', label: 'Lijst', icon: 'list' },
  { value: 'board', label: 'Bord', icon: 'columns-3' },
  { value: 'personal', label: 'Persoonlijk', icon: 'person' },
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
  /** Start with my own tasks that are not done, or past their deadline. */
  initialOwn?: 'open' | 'te-laat';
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

function FilterToken({ filter }: { filter: TaskFilter }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'dismiss', () => filter.onChange(''));
  const chosen = filter.options.find((o) => o.value === filter.value)?.label ?? filter.value;
  return <nldd-token ref={ref} control="dismiss" text={`${filter.label}: ${chosen}`} />;
}

/** What is filtered on, while the fields themselves are behind a button. */
function ActiveFilters({ filters }: { filters: TaskFilter[] }) {
  const active = filters.filter((f) => f.value);
  if (active.length === 0) return null;
  return (
    <nldd-container layout="wrap" gap="8" vertical-alignment="center">
      {active.map((f) => (
        <FilterToken key={f.label} filter={f} />
      ))}
    </nldd-container>
  );
}

export function TaskView({ tasks, defaultNodeId, initialOwn }: TaskViewProps) {
  const { hasPermission } = usePermissions();
  const [showCreateForm, setShowCreateForm] = useState(false);
  usePhoneAction(hasPermission('task:create') ? 'Nieuwe taak' : undefined, () => setShowCreateForm(true));
  const phone = useIsPhone();
  const [viewMode, setViewMode] = useState<ViewMode>(getStoredView);
  const { openTaskDetail } = useTaskDetail();
  const [statusFilter, setStatusFilter] = useState<string>(initialOwn === 'open' ? NOT_DONE : initialOwn === 'te-laat' ? OVERDUE : '');
  const [priorityFilter, setPriorityFilter] = useState<string>('');
  const [personFilter, setPersonFilter] = useState<string>(initialOwn ? MY_TASKS_SENTINEL : '');
  const [eenheidFilter, setEenheidFilter] = useState<string>('');

  const { data: people } = usePeople();
  const { data: eenheden } = useOrganisatieFlat();
  const { currentPerson } = useCurrentPerson();

  const personOptions: SelectOption[] = useMemo(() => [
    { value: '', label: 'Alle personen' },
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
    openTaskDetail(task.id);
  }, [openTaskDetail]);

  const filteredTasks = useMemo(() => {
    const effectivePersonId = personFilter === MY_TASKS_SENTINEL
      ? currentPerson?.id ?? null
      : personFilter || null;
    return tasks.filter((task) => {
      if (!matchesStatus(task, statusFilter)) return false;
      if (priorityFilter && task.priority !== priorityFilter) return false;
      if (effectivePersonId && task.assignee_id !== effectivePersonId) return false;
      if (eenheidFilter && task.organisatie_eenheid_id !== eenheidFilter) return false;
      return true;
    });
  }, [tasks, statusFilter, priorityFilter, personFilter, eenheidFilter, currentPerson]);

  const filters: TaskFilter[] = [
    { label: 'Status', value: statusFilter, onChange: setStatusFilter, options: statusOptions, searchable: false },
    { label: 'Prioriteit', value: priorityFilter, onChange: setPriorityFilter, options: priorityOptions, searchable: false },
    { label: 'Persoon', value: personFilter, onChange: setPersonFilter, options: personOptions, searchable: true },
    { label: 'Eenheid', value: eenheidFilter, onChange: setEenheidFilter, options: eenheidOptions, searchable: true },
  ];

  return (
    <nldd-container gap="24" sm-gap="16">
      {/* Filters on the left, the view switcher and the new-task action on
          the right. A row rather than an nldd-toolbar: a toolbar moves
          what does not fit into a menu, and a field or a switcher has no form
          to take there, so on a phone the filters were gone. */}
      <nldd-container layout="row" gap="8" vertical-alignment="top">
        <nldd-container grow width="0">
          <FilterPanel activeCount={filters.filter((f) => f.value).length}>
            {phone ? (
              filters.map((f) => <FilterField key={f.label} filter={f} withLabel />)
            ) : (
              <nldd-container layout="wrap" gap="8" vertical-alignment="center">
                {filters.map((f) => (
                  <nldd-container key={f.label} grow width="176px" max-width="208px">
                    <FilterField filter={f} />
                  </nldd-container>
                ))}
              </nldd-container>
            )}
          </FilterPanel>
        </nldd-container>
        <nldd-container layout="row" width="fit-content" gap="8" vertical-alignment="center">
          <ViewToggle value={viewMode} onChange={handleViewChange} options={VIEW_OPTIONS} size="md" />
          {!phone && hasPermission('task:create') && (
            <NlddButton startIcon="plus" onClick={() => setShowCreateForm(true)} text="Nieuwe taak" />
          )}
        </nldd-container>
      </nldd-container>

      {phone && <ActiveFilters filters={filters} />}

      {/* Content */}
      {viewMode === 'list' ? (
        <TaskList tasks={filteredTasks} onEditTask={handleTaskClick} />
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
      />
    </nldd-container>
  );
}
