import { TaskPriority, type Lead, type Task } from '@/types';
import { isClosedTask } from '@/utils/taskStatus';

export type Todo = { kind: 'task'; date: string | null; task: Task } | { kind: 'lead'; date: string | null; lead: Lead };

const PRIORITY_ORDER: TaskPriority[] = [TaskPriority.KRITIEK, TaskPriority.HOOG, TaskPriority.NORMAAL, TaskPriority.LAAG];
const urgency = (todo: Todo) => (todo.kind === 'task' ? PRIORITY_ORDER.indexOf(todo.task.priority) : PRIORITY_ORDER.indexOf(TaskPriority.NORMAAL));

/** My open tasks and the leads that need something from me: what is due first on top, then the most urgent without a date. */
export function todosOf(tasks: Task[], leads: Lead[]): Todo[] {
  const todos: Todo[] = [
    ...tasks.filter((task) => !isClosedTask(task)).map((task) => ({ kind: 'task' as const, date: task.due_date ?? null, task })),
    ...leads.map((lead) => ({ kind: 'lead' as const, date: lead.next_action_date, lead })),
  ];
  return todos.sort((a, b) => {
    if (a.date !== b.date) return !a.date ? 1 : !b.date ? -1 : a.date.localeCompare(b.date);
    return urgency(a) - urgency(b);
  });
}
