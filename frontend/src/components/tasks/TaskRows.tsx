import { Lijst, type LijstRijProps } from '@/components/common/LijstRij';
import type { Task } from '@/types';
import { TaskRow } from './TaskRow';

interface TaskRowsProps {
  tasks: Task[];
  /** The name of the list for a screen reader. */
  label: string;
  onOpen: (task: Task) => void;
  showStatus?: boolean;
  zonderPersoon?: boolean;
  knop?: (task: Task) => LijstRijProps['knop'];
}

/** One group of tasks as a list, a part at a time. */
export function TaskRows({ tasks, label, onOpen, showStatus, zonderPersoon, knop }: TaskRowsProps) {
  return (
    <Lijst rijen={tasks} wat="taken" label={label}>
      {(task) => <TaskRow key={task.id} task={task} onOpen={onOpen} showStatus={showStatus} zonderPersoon={zonderPersoon} knop={knop?.(task)} />}
    </Lijst>
  );
}
