import { LijstRij, type LijstRijProps } from '@/components/common/LijstRij';
import { PHONE_MAX, shorten } from '@/components/inbox/cellText';
import { TaskPriority, TaskStatus, TASK_PRIORITY_COLORS, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from '@/types';
import type { Task } from '@/types';
import { formatDateShort } from '@/utils/dates';
import { isTaskOverdue } from '@/utils/taskStatus';
import { previewText } from '@/utils/richtext';
import { useTaakAfvinken } from './useTaakAfvinken';

interface TaskRowProps {
  task: Task;
  onOpen: (task: Task) => void;
  /** For a list that is not grouped by status. */
  showStatus?: boolean;
  /** For the list of one person, whose name stands above it. */
  zonderPersoon?: boolean;
  /** What this list lets you do with it at once. */
  knop?: LijstRijProps['knop'];
}

const URGENT = new Set<TaskPriority>([TaskPriority.KRITIEK, TaskPriority.HOOG]);

/** One task in a list: the circle checks it off, the rest opens it. Only a priority that asks for attention is named. */
export function TaskRow({ task, onOpen, showStatus = false, zonderPersoon = false, knop }: TaskRowProps) {
  const { isDone, toggleDone } = useTaakAfvinken(task);
  const subtasks = task.subtasks ?? [];
  const doneSubtasks = subtasks.filter((s) => s.status === TaskStatus.DONE).length;

  return (
    <LijstRij
      titel={task.title}
      afvinken={{ af: isDone, onToggle: toggleDone }}
      onOpen={() => onOpen(task)}
      gedempt={isDone}
      knop={knop}
      soort={URGENT.has(task.priority) && !isDone
        ? { tekst: TASK_PRIORITY_LABELS[task.priority], kleur: TASK_PRIORITY_COLORS[task.priority] }
        : null}
      feiten={[
        !zonderPersoon && (task.assignee ? `${task.assignee.naam}${task.assignee.is_agent ? ' (agent)' : ''}` : 'Nog niemand'),
        task.organisatie_eenheid?.naam,
        subtasks.length > 0 && `${doneSubtasks}/${subtasks.length} subtaken`,
        task.work_type,
      ]}
      tekst={shorten(previewText(task.description ?? ''), PHONE_MAX)}
      status={showStatus ? { tekst: TASK_STATUS_LABELS[task.status], kleur: isDone ? 'groen' : 'coolgray' } : undefined}
      datum={task.due_date ? { tekst: formatDateShort(task.due_date), laat: isTaskOverdue(task) } : null}
    />
  );
}
