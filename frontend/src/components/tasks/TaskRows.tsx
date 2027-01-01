import { InDelen } from '@/components/common/InDelen';
import type { Task } from '@/types';
import { TaskRow } from './TaskRow';

interface TaskRowsProps {
  tasks: Task[];
  /** The name of the list for a screen reader. */
  label: string;
  onOpen: (task: Task) => void;
  showStatus?: boolean;
}

/** One group of tasks as a list, a part at a time. */
export function TaskRows({ tasks, label, onOpen, showStatus }: TaskRowsProps) {
  return (
    <InDelen rows={tasks} wat="taken">
      {(shown) => (
        <nldd-list appearance="box-base" accessible-label={label}>
          {shown.map((task) => (
            <TaskRow key={task.id} task={task} onOpen={onOpen} showStatus={showStatus} />
          ))}
        </nldd-list>
      )}
    </InDelen>
  );
}
