import { useRef } from 'react';

import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { Icon } from '@/components/nldd/Icon';
import { useNlddEvent } from '@/components/nldd/events';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useUpdateTask } from '@/hooks/useTasks';
import { useOpNaam } from '@/contexts/OpNaamContext';
import {
  TaskStatus,
  TaskPriority,
  TASK_PRIORITY_LABELS,
  TASK_PRIORITY_COLORS,
  TASK_STATUS_LABELS,
} from '@/types';
import type { Task } from '@/types';
import { richTextToPlain } from '@/utils/richtext';
import { isOverdue as checkOverdue, formatDateShort } from '@/utils/dates';

interface TaskCardProps {
  task: Task;
  onEdit?: (task: Task) => void;
  compact?: boolean;
}

const priorityIcons: Partial<Record<TaskPriority, string>> = {
  [TaskPriority.KRITIEK]: 'exclamation-triangle',
  [TaskPriority.HOOG]: 'exclamation-triangle',
};

/**
 * A task title that opens the task's editor.
 *
 * It opens an in-page editor rather than a URL, so it is a button and not a
 * link. The click is stopped here so it does not also reach the card's own
 * onClick, which would open the task a second time.
 */
function TaskTitleButton({ title, onOpen }: { title: string; onOpen: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', (e) => {
    e.stopPropagation();
    onOpen();
  });
  return (
    <nldd-text size="sm" weight="medium">
      <p><nldd-button ref={ref} text={title} appearance="neutral-transparent" size="inherit" /></p>
    </nldd-text>
  );
}

export function TaskCard({ task, onEdit, compact = false }: TaskCardProps) {
  const updateTask = useUpdateTask();
  const vraagOpNaam = useOpNaam();
  const isDone = task.status === TaskStatus.DONE;
  const isOverdue =
    task.due_date && checkOverdue(task.due_date) && !isDone;

  const subtasks = task.subtasks ?? [];
  const doneSubtasks = subtasks.filter((s) => s.status === TaskStatus.DONE).length;

  const handleToggleDone = () => {
    const status = isDone ? TaskStatus.OPEN : TaskStatus.DONE;
    updateTask.mutate(
      { id: task.id, data: { status } },
      // Afgevinkt zonder eigenaar: vragen of hij op naam moet.
      { onSuccess: () => vraagOpNaam(task, status, task.casus?.initiatief_id) },
    );
  };

  const handleCardClick = () => {
    onEdit?.(task);
  };

  return (
    <Card
      data-taak-id={task.id}
      hoverable={!!onEdit}
      onClick={onEdit ? handleCardClick : undefined}
    >
      <nldd-container layout="row" gap="12" vertical-alignment="top">
        {/* Checkbox */}
        <nldd-container width="fit-content" onClick={(e: React.MouseEvent) => e.stopPropagation()}>
          <NlddIconButton
            icon={isDone ? 'check-mark-circle' : 'circle'}
            variant="neutral-transparent"
            size="sm"
            accessibleLabel={isDone ? 'Markeer als niet afgerond' : 'Markeer als afgerond'}
            onClick={handleToggleDone}
          />
        </nldd-container>

        {/* Content */}
        <nldd-container grow width="0" gap="4">
          {/* The title is the operable element, not the card: the card holds
              the done-checkbox, and a control inside a button is invalid. The
              card's own onClick stays as a pointer convenience on top of it. */}
          {onEdit ? (
            <TaskTitleButton title={task.title} onOpen={handleCardClick} />
          ) : (
            <nldd-text size="sm" weight="medium" color={isDone ? 'secondary' : 'content'}>
              <p>{task.title}</p>
            </nldd-text>
          )}

          {!compact && task.description && (
            <nldd-text size="xs" color="secondary">
              <p>{richTextToPlain(task.description)}</p>
            </nldd-text>
          )}

          <nldd-container layout="wrap" gap="8" vertical-alignment="center">
            <Badge
              color={TASK_PRIORITY_COLORS[task.priority]}
              dot
              icon={priorityIcons[task.priority]}
            >
              {TASK_PRIORITY_LABELS[task.priority]}
            </Badge>

            {!compact && (
              <Badge color={isDone ? 'groen' : 'coolgray'}>
                {TASK_STATUS_LABELS[task.status]}
              </Badge>
            )}

            {task.due_date && (
              <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
                <Icon name="clock" size="xs" />
                <nldd-text size="xs" color={isOverdue ? 'critical' : 'secondary'} weight={isOverdue ? 'bold' : 'regular'}>
                  <p>{formatDateShort(task.due_date)}</p>
                </nldd-text>
              </nldd-container>
            )}

            {task.assignee && (
              <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
                {task.assignee.is_agent ? (
                  <nldd-icon icon="sparkles" size="16" color="paars" aria-hidden="true" />
                ) : (
                  <Icon name="person" size="xs" />
                )}
                <nldd-text size="xs" color="secondary"><p>{task.assignee.naam}</p></nldd-text>
              </nldd-container>
            )}

            {task.organisatie_eenheid && (
              <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
                <Icon name="apartment-building" size="xs" />
                <nldd-text size="xs" color="secondary"><p>{task.organisatie_eenheid.naam}</p></nldd-text>
              </nldd-container>
            )}

            {task.work_type && (
              <Badge color="donkerblauw">{task.work_type}</Badge>
            )}

            {subtasks.length > 0 && (
              <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
                <Icon name="tree-structure" size="xs" />
                <nldd-text size="xs" color="secondary"><p>{doneSubtasks}/{subtasks.length}</p></nldd-text>
              </nldd-container>
            )}
          </nldd-container>
        </nldd-container>
      </nldd-container>
    </Card>
  );
}
