import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ViewToggle } from '@/components/common/ViewToggle';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { TaskView } from '@/components/tasks/TaskView';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePermissions } from '@/hooks/usePermissions';
import { lazyPage } from '@/utils/lazyPage';
import { useTasks, useTasksByPerson } from '@/hooks/useTasks';

const EenheidOverzicht = lazyPage(() => import('@/components/eenheid/EenheidOverzicht').then((m) => m.EenheidOverzicht));

const WEERGAVEN = [
  { value: 'taken', label: 'Alle taken' },
  { value: 'eenheid', label: 'Per eenheid' },
] as const;

/** The tasks themselves, and who in an eenheid has which (`?toon=eenheid`). */
export function TasksPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  // The overview starts with picking an eenheid.
  const mayPickEenheid = usePermissions().hasPermission('org:read');
  const tab = mayPickEenheid && searchParams.get('toon') === 'eenheid' ? 'eenheid' : 'taken';

  return (
    <nldd-container gap="16" sm-gap="12">
      {mayPickEenheid && (
        <ViewToggle<'taken' | 'eenheid'>
          variant="text"
          value={tab}
          options={[...WEERGAVEN]}
          onChange={(next) => setSearchParams(next === 'eenheid' ? { toon: 'eenheid' } : {})}
          accessibleLabel="Weergave van de taken"
        />
      )}
      {tab === 'eenheid' ? <EenheidOverzicht /> : <AllTasks />}
    </nldd-container>
  );
}

/**
 * `?toon=open` and `?toon=te-laat` are where the numbers on the inbox lead: my
 * own tasks that are not done, or past their deadline. `?task=<id>` opens a
 * task; TaskDetailProvider does that.
 */
function AllTasks() {
  const { currentPersonId } = useCurrentPerson();
  const { data: tasks, isLoading, isError, refetch } = useTasks();
  // My own tasks also when they belong to a unit outside my scope, which the
  // full list leaves out: the inbox counts those as well.
  const { data: ownTasks, isLoading: ownLoading } = useTasksByPerson(currentPersonId ?? null);
  const [searchParams] = useSearchParams();
  const toon = searchParams.get('toon');

  const all = useMemo(() => {
    const known = new Set((tasks ?? []).map((t) => t.id));
    return [...(tasks ?? []), ...(ownTasks ?? []).filter((t) => !known.has(t.id))];
  }, [tasks, ownTasks]);

  if (isLoading || ownLoading) {
    return (
      <nldd-container padding="32">
        <LoadingSpinner />
      </nldd-container>
    );
  }
  if (isError && !tasks) return <LoadError what="De taken" onRetry={() => void refetch()} />;

  return <TaskView key={toon ?? ''} tasks={all} initialOwn={toon === 'open' || toon === 'te-laat' ? toon : undefined} />;
}
