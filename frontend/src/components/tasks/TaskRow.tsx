import { useRef } from 'react';

import { Badge } from '@/components/common/Badge';
import { cellText, PHONE_MAX, shorten } from '@/components/inbox/cellText';
import { useNlddEvent } from '@/components/nldd/events';
import { TaskPriority, TaskStatus, TASK_PRIORITY_COLORS, TASK_PRIORITY_LABELS, TASK_STATUS_LABELS } from '@/types';
import type { Task } from '@/types';
import { formatDateShort, isOverdue as checkOverdue } from '@/utils/dates';
import { richTextToPlain } from '@/utils/richtext';
import { useTaakAfvinken } from './useTaakAfvinken';

interface TaskRowProps {
  task: Task;
  onOpen: (task: Task) => void;
  /** For a list that is not grouped by status. */
  showStatus?: boolean;
}

const URGENT = new Set<TaskPriority>([TaskPriority.KRITIEK, TaskPriority.HOOG]);

/**
 * One task as a row of an `nldd-list`: the circle checks it off, the rest
 * opens it.
 *
 * When narrow, everything about the task is one line under the title, and only
 * a priority that asks for attention is named. From 800px up the same facts
 * stand in columns, with the description under the title. The list measures its
 * own width, not the window's: next to the sidebar a 1280px window leaves less
 * than `lg`, so the named breakpoints fall on the wrong side.
 */
export function TaskRow({ task, onOpen, showStatus = false }: TaskRowProps) {
  const { isDone, toggleDone } = useTaakAfvinken(task);
  const checkRef = useRef<HTMLElement>(null);
  const openRef = useRef<HTMLElement>(null);
  useNlddEvent(checkRef, 'click', toggleDone);
  useNlddEvent(openRef, 'click', () => onOpen(task));

  const title = cellText(task.title);
  const subtasks = task.subtasks ?? [];
  const doneSubtasks = subtasks.filter((s) => s.status === TaskStatus.DONE).length;
  const extra = [
    subtasks.length > 0 ? `${doneSubtasks}/${subtasks.length} subtaken` : '',
    task.work_type ?? '',
  ];
  const assignee = task.assignee
    ? `${task.assignee.naam}${task.assignee.is_agent ? ' (agent)' : ''}`
    : '';
  const eenheid = task.organisatie_eenheid?.naam ?? '';
  const join = (parts: string[]) => cellText(parts.filter(Boolean).join(' · '));

  const phoneLine = join([
    URGENT.has(task.priority) ? TASK_PRIORITY_LABELS[task.priority] : '',
    showStatus ? TASK_STATUS_LABELS[task.status] : '',
    assignee,
    eenheid,
    ...extra,
  ]);
  const wideLine = join([shorten(richTextToPlain(task.description ?? ''), PHONE_MAX), ...extra]);

  const date = task.due_date ? formatDateShort(task.due_date) : '';
  const overdue = !!task.due_date && !isDone && checkOverdue(task.due_date);
  const color = isDone ? { color: 'secondary' as const } : {};

  return (
    <nldd-list-item data-taak-id={task.id}>
      <nldd-list-item-segment
        ref={checkRef}
        button
        accessible-label={`${isDone ? 'Markeer als niet afgerond' : 'Markeer als afgerond'}: ${task.title}`}
      >
        <nldd-icon-cell
          icon={isDone ? 'check-mark-circle' : 'circle'}
          color={isDone ? 'secondary' : 'accent'}
        />
        <nldd-spacer-cell size="12" />
      </nldd-list-item-segment>
      <nldd-list-item-segment ref={openRef} button width="full">
        <nldd-text-cell
          hide-above="800px"
          hyphens
          text={title}
          {...(phoneLine ? { 'supporting-text': phoneLine } : {})}
          {...color}
        />
        <nldd-text-cell
          hide-below="800px"
          text={title}
          {...(wideLine ? { 'supporting-text': wideLine } : {})}
          {...color}
        />
        {showStatus && (
          <nldd-cell hide-below="800px" width="112px">
            <Badge color={isDone ? 'groen' : 'coolgray'}>{TASK_STATUS_LABELS[task.status]}</Badge>
          </nldd-cell>
        )}
        <nldd-cell hide-below="800px" width="96px">
          <Badge color={TASK_PRIORITY_COLORS[task.priority]} dot>
            {TASK_PRIORITY_LABELS[task.priority]}
          </Badge>
        </nldd-cell>
        <nldd-text-cell
          hide-below="800px"
          width="184px"
          size="sm"
          text={assignee || 'Niet toegewezen'}
          {...(eenheid ? { 'supporting-text': eenheid } : {})}
          {...(assignee ? {} : { color: 'secondary' as const })}
        />
        <nldd-spacer-cell size="8" />
        <nldd-text-cell
          width="fit-content"
          min-width="56px"
          size="sm"
          horizontal-alignment="right"
          text={date}
          color={overdue ? 'critical' : 'secondary'}
        />
      </nldd-list-item-segment>
    </nldd-list-item>
  );
}
