import { TaskStatus } from '@/types';
import { isOverdue } from '@/utils/dates';

/** Done or cancelled: nobody has to do anything for it anymore. */
export function isClosedTask(task: { status: TaskStatus | string }): boolean {
  return task.status === TaskStatus.DONE || task.status === TaskStatus.CANCELLED;
}

/** Past its deadline while it still has to be done. */
export function isTaskOverdue(task: { status: TaskStatus | string; due_date?: string | null }): boolean {
  return !!task.due_date && !isClosedTask(task) && isOverdue(task.due_date);
}
