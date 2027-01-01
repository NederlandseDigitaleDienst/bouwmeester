import { TaskPriority, type BacklogIssue, type Lead, type Task } from '@/types';
import { isClosedTask } from '@/utils/taskStatus';

export type Todo =
  | { kind: 'task'; date: string | null; task: Task }
  | { kind: 'lead'; date: string | null; lead: Lead }
  | { kind: 'vraag'; date: null; vraag: BacklogIssue };

const PRIORITY_ORDER: TaskPriority[] = [TaskPriority.KRITIEK, TaskPriority.HOOG, TaskPriority.NORMAAL, TaskPriority.LAAG];
const urgency = (todo: Todo) => PRIORITY_ORDER.indexOf(todo.kind === 'task' ? todo.task.priority : TaskPriority.NORMAAL);

/**
 * My open tasks and questions and the leads that need something from me: what
 * is due first on top, then the most urgent without a date. A question has no
 * date, and goes before tasks that are just as urgent: there are fewer of them
 * and they are larger.
 */
export function todosOf(tasks: Task[], leads: Lead[], vragen: BacklogIssue[] = []): Todo[] {
  const todos: Todo[] = [
    ...vragen.map((vraag) => ({ kind: 'vraag' as const, date: null, vraag })),
    ...tasks.filter((task) => !isClosedTask(task)).map((task) => ({ kind: 'task' as const, date: task.due_date ?? null, task })),
    ...leads.map((lead) => ({ kind: 'lead' as const, date: lead.next_action_date, lead })),
  ];
  return todos.sort((a, b) => {
    if (a.date !== b.date) return !a.date ? 1 : !b.date ? -1 : a.date.localeCompare(b.date);
    return urgency(a) - urgency(b);
  });
}
