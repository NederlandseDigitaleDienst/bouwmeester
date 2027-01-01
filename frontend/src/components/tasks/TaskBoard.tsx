import { useRef, useState } from 'react';
import type { NLDDMoveEventDetail } from '@nldd/design-system/kanban';

import { MeerTonen } from '@/components/common/MeerTonen';
import { useNlddEvent } from '@/components/nldd/events';
import { TaskCard } from './TaskCard';
import { SCREEN_OF_CARDS, useFirstRows } from '@/hooks/useFirstRows';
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

interface TaskColumnProps extends TaskBoardProps {
  status: TaskStatus;
  /** Tasks someone just dragged: they stay on screen wherever they land. */
  moved: ReadonlySet<string>;
}

function TaskColumn({ status, tasks, moved, onEditTask }: TaskColumnProps) {
  const inColumn = tasks.filter((t) => t.status === status);
  const { shown, hasMore, auto, showMore } = useFirstRows(inColumn, SCREEN_OF_CARDS);
  const first = new Set(shown);
  const visible = hasMore ? inColumn.filter((t) => first.has(t) || moved.has(t.id)) : inColumn;

  return (
    <nldd-kanban-column value={status} text={TASK_STATUS_LABELS[status]}>
      {/* The column counts its cards, and these are not all of them. */}
      {hasMore && (
        <nldd-title slot="header" size="display-6" heading-level={2} text={`${TASK_STATUS_LABELS[status]} (${inColumn.length})`} />
      )}
      {visible.map((task) => (
        <TaskCard key={task.id} task={task} onEdit={onEditTask} compact />
      ))}
      {hasMore && (
        <nldd-container slot="footer">
          <MeerTonen zichtbaar={visible.length} totaal={inColumn.length} wat="taken" auto={auto} onMeer={showMore} />
        </nldd-container>
      )}
    </nldd-kanban-column>
  );
}

export function TaskBoard({ tasks, onEditTask }: TaskBoardProps) {
  const updateTask = useUpdateTask();
  const vraagOpNaam = useOpNaam();
  const bordRef = useRef<HTMLElement>(null);
  const [moved, setMoved] = useState<ReadonlySet<string>>(new Set());

  // Het bord meldt slepen en Alt met de pijltjes allebei als `move`; zelf
  // verplaatst het niets, dat doet de nieuwe status van de taak.
  useNlddEvent(bordRef, 'move', (event) => {
    const { item, toColumn } = (event as CustomEvent<NLDDMoveEventDetail>).detail;
    const status = toColumn as TaskStatus;
    const task = tasks.find((t) => t.id === item.dataset.taakId);
    if (!task || task.status === status) return;

    setMoved((ids) => new Set(ids).add(task.id));
    updateTask.mutate(
      { id: task.id, data: { status } },
      // Zonder eigenaar naar In uitvoering of Afgerond: vragen of hij op naam moet.
      { onSuccess: () => vraagOpNaam(task, status, task.casus?.initiatief_id) },
    );
  });

  return (
    <nldd-kanban ref={bordRef} accessible-label="Taken per status">
      {BOARD_COLUMNS.map((status) => (
        <TaskColumn key={status} status={status} tasks={tasks} moved={moved} onEditTask={onEditTask} />
      ))}
    </nldd-kanban>
  );
}
