import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { TaskView } from '@/components/tasks/TaskView';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useTasks, useTasksByPerson } from '@/hooks/useTasks';

/**
 * `?toon=open` and `?toon=te-laat` are where the numbers on the inbox lead: my
 * own tasks that are not done, or past their deadline. `?task=<id>` opens a
 * task; TaskDetailProvider does that.
 */
export function TasksPage() {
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
