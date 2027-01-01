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

type Weergave = 'mijn' | 'alle' | 'eenheid';

/**
 * My own tasks first, then everyone's (`?toon=alle`), and who in an eenheid has
 * which (`?toon=eenheid`). `?toon=open` and `?toon=te-laat` are my own tasks
 * that are not done, or past their deadline. `?task=<id>` opens a task;
 * TaskDetailProvider does that.
 */
export function TasksPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  // The overview starts with picking an eenheid.
  const mayPickEenheid = usePermissions().hasPermission('org:read');
  const { currentPersonId } = useCurrentPerson();
  const toon = searchParams.get('toon');
  // Nobody is picked in local development: then there is no "my".
  const weergaven: { value: Weergave; label: string }[] = [
    ...(currentPersonId ? [{ value: 'mijn' as const, label: 'Mijn taken' }] : []),
    { value: 'alle', label: 'Alle taken' },
    ...(mayPickEenheid ? [{ value: 'eenheid' as const, label: 'Per eenheid' }] : []),
  ];
  const tab = weergaven.find((w) => w.value === toon)?.value ?? weergaven[0].value;

  return (
    <nldd-container gap="16" sm-gap="12">
      {weergaven.length > 1 && (
        <ViewToggle<Weergave>
          variant="text"
          value={tab}
          options={weergaven}
          onChange={(next) => setSearchParams(next === 'mijn' ? {} : { toon: next })}
          accessibleLabel="Weergave van de taken"
        />
      )}
      {tab === 'eenheid' ? <EenheidOverzicht /> : tab === 'alle' ? <AllTasks /> : <MyTasks late={toon === 'te-laat'} />}
    </nldd-container>
  );
}

/** Also those of a unit outside my scope, which the full list leaves out. */
function MyTasks({ late }: { late: boolean }) {
  const { currentPersonId } = useCurrentPerson();
  const { data: tasks, isLoading, isError, refetch } = useTasksByPerson(currentPersonId);

  if (isLoading) return <LoadingSpinner padding="32" />;
  if (isError && !tasks) return <LoadError what="Je taken" onRetry={() => void refetch()} />;
  return <TaskView key={String(late)} tasks={tasks ?? []} own={late ? 'te-laat' : 'open'} />;
}

function AllTasks() {
  const { data: tasks, isLoading, isError, refetch } = useTasks();

  if (isLoading) return <LoadingSpinner padding="32" />;
  if (isError && !tasks) return <LoadError what="De taken" onRetry={() => void refetch()} />;
  return <TaskView tasks={tasks ?? []} />;
}
