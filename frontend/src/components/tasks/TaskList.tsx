import { TaskRows } from './TaskRows';
import { sorteer } from '@/utils/sorteer';
import { TaskStatus, TASK_STATUS_LABELS } from '@/types';
import type { Task } from '@/types';

export type TaskSort = '' | 'due_date' | 'created_at' | 'updated_at' | 'title';

interface TaskListProps {
  tasks: Task[];
  /** Leeg: per status bij elkaar. Anders één lijst in die volgorde. */
  sortBy?: TaskSort;
  onEditTask: (task: Task) => void;
}

export function TaskList({ tasks, sortBy = '', onEditTask }: TaskListProps) {
  if (sortBy) {
    const nieuwsteEerst = sortBy === 'created_at' || sortBy === 'updated_at';
    return <TaskRows tasks={sorteer(tasks, (t) => t[sortBy], nieuwsteEerst)} label="Taken" onOpen={onEditTask} showStatus />;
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
            <TaskRows tasks={groupTasks} label={`Taken: ${TASK_STATUS_LABELS[status]}`} onOpen={onEditTask} />
          </nldd-container>
        );
      })}
    </nldd-container>
  );
}
