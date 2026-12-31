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
    updateTask.mutate(
      { id: task.id, data: { status } },
      // Afgevinkt zonder eigenaar: vragen of hij op naam moet.
      { onSuccess: () => vraagOpNaam(task, status, task.casus?.initiatief_id) },
    );
  };

  return { isDone, toggleDone };
}
