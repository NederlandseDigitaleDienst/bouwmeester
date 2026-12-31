import { useRef } from 'react';
import type { NLDDMoveEventDetail } from '@nldd/design-system/kanban';

import { useNlddEvent } from '@/components/nldd/events';
import { TaskCard } from './TaskCard';
import { useUpdateTask } from '@/hooks/useTasks';
import { useOpNaam } from '@/contexts/OpNaamContext';
import { TaskStatus, TASK_STATUS_LABELS } from '@/types';
import type { Task } from '@/types';

interface TaskBoardProps {
  tasks: Task[];
  onEditTask: (task: Task) => void;
}

const BOARD_COLUMNS: TaskStatus[] = [
  TaskStatus.OPEN,
  TaskStatus.IN_PROGRESS,
  TaskStatus.DONE,
];

export function TaskBoard({ tasks, onEditTask }: TaskBoardProps) {
  const updateTask = useUpdateTask();
  const vraagOpNaam = useOpNaam();
  const bordRef = useRef<HTMLElement>(null);

  // Het bord meldt slepen en Alt met de pijltjes allebei als `move`; zelf
  // verplaatst het niets, dat doet de nieuwe status van de taak.
  useNlddEvent(bordRef, 'move', (event) => {
    const { item, toColumn } = (event as CustomEvent<NLDDMoveEventDetail>).detail;
    const status = toColumn as TaskStatus;
    const task = tasks.find((t) => t.id === item.dataset.taakId);
    if (!task || task.status === status) return;

    updateTask.mutate(
      { id: task.id, data: { status } },
      // Zonder eigenaar naar In uitvoering of Afgerond: vragen of hij op naam moet.
      { onSuccess: () => vraagOpNaam(task, status, task.casus?.initiatief_id) },
    );
  });

  return (
    <nldd-kanban ref={bordRef} accessible-label="Taken per status">
      {BOARD_COLUMNS.map((status) => (
        <nldd-kanban-column key={status} value={status} text={TASK_STATUS_LABELS[status]}>
          {tasks
            .filter((t) => t.status === status)
            .map((task) => (
              <TaskCard key={task.id} task={task} onEdit={onEditTask} compact />
            ))}
        </nldd-kanban-column>
      ))}
    </nldd-kanban>
  );
}
