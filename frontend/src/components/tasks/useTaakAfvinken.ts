import { useOpNaam } from '@/contexts/OpNaamContext';
import { useUpdateTask } from '@/hooks/useTasks';
import { TaskStatus } from '@/types';
import type { Task } from '@/types';

/** Het rondje voor een taak: afvinken, of terugzetten naar open. */
export function useTaakAfvinken(task: Task) {
  const updateTask = useUpdateTask();
  const vraagOpNaam = useOpNaam();
  const isDone = task.status === TaskStatus.DONE;

  const toggleDone = () => {
    const status = isDone ? TaskStatus.OPEN : TaskStatus.DONE;
    // Afgevinkt zonder eigenaar: vragen of hij op naam moet. Via de promise,
    // want de rij verhuist meteen naar een andere groep en een callback van
    // `mutate` vervalt als de rij weg is.
    updateTask.mutateAsync({ id: task.id, data: { status } }).then(
      () => vraagOpNaam(task, status, task.casus?.initiatief_id),
      () => {}, // de melding is al getoond
    );
  };

  return { isDone, toggleDone };
}
