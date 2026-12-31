import { TaskRow } from './TaskRow';
import { EmptyState } from '@/components/common/EmptyState';
import { TaskStatus, TASK_STATUS_LABELS } from '@/types';
import type { Task } from '@/types';

interface TaskListProps {
  tasks: Task[];
  onEditTask: (task: Task) => void;
}

export function TaskList({ tasks, onEditTask }: TaskListProps) {
  if (tasks.length === 0) {
    return (
      <EmptyState
        icon="check-list"
        title="Geen taken gevonden"
        description="Er zijn geen taken die voldoen aan de huidige filters."
      />
    );
  }

  // Group tasks by status
  const groupedTasks = tasks.reduce(
    (groups, task) => {
      const key = task.status;
      if (!groups[key]) groups[key] = [];
      groups[key].push(task);
      return groups;
    },
    {} as Record<string, Task[]>,
  );

  // Show in logical order
  const statusOrder = [
    TaskStatus.OPEN,
    TaskStatus.IN_PROGRESS,
    TaskStatus.DONE,
    TaskStatus.CANCELLED,
  ];

  return (
    <nldd-container gap="24">
      {statusOrder.map((status) => {
        const groupTasks = groupedTasks[status];
        if (!groupTasks || groupTasks.length === 0) return null;

        return (
          <nldd-container key={status} gap="8">
            <nldd-title
              size="display-6"
              heading-level={2}
              text={`${TASK_STATUS_LABELS[status]} (${groupTasks.length})`}
            />
            <nldd-list appearance="box-base" accessible-label={`Taken: ${TASK_STATUS_LABELS[status]}`}>
              {groupTasks.map((task) => (
                <TaskRow key={task.id} task={task} onOpen={onEditTask} />
              ))}
            </nldd-list>
          </nldd-container>
        );
      })}
    </nldd-container>
  );
}
