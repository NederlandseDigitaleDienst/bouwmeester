import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TaskPriority, TaskStatus, type Lead, type Task } from '@/types';
import { InboxTodo } from './InboxTodo';
import { todosOf } from './todo';

type Answer = { data?: unknown[]; isLoading: boolean; isError: boolean; refetch: () => void };
const state = vi.hoisted(() => ({ tasks: {} as unknown, leads: {} as unknown }));
vi.mock('@/hooks/useTasks', () => ({ useTasksByPerson: () => state.tasks }));
vi.mock('@/hooks/useLeads', () => ({ useLeads: () => state.leads }));
vi.mock('@/contexts/TaskDetailContext', () => ({ useTaskDetail: () => ({ openTaskDetail: vi.fn() }) }));
vi.mock('@/contexts/LeadDetailContext', () => ({ useLeadDetail: () => ({ openLeadDetail: vi.fn() }) }));
vi.mock('@/components/tasks/useTaakAfvinken', () => ({ useTaakAfvinken: () => ({ toggleDone: vi.fn() }) }));

const answer = (data?: unknown[], more: Partial<Answer> = {}): Answer => ({ data, isLoading: false, isError: false, refetch: vi.fn(), ...more });
const task = (id: string, due_date?: string, more: Partial<Task> = {}) =>
  ({ id, title: id, status: TaskStatus.OPEN, priority: TaskPriority.NORMAAL, due_date, ...more }) as Task;
const lead = (id: string, next_action_date: string) => ({ id, title: id, next_action: null, next_action_date }) as Lead;
const show = () => render(<MemoryRouter><InboxTodo personId="p1" /></MemoryRouter>).container;
const texts = (c: HTMLElement) => [...c.querySelectorAll('nldd-list-item')].map((r) => r.querySelector('nldd-text-cell')?.getAttribute('text'));

describe('todosOf', () => {
  it('zet wat het eerst moet bovenaan, en zonder datum het dringendste eerst', () => {
    const tasks = [
      task('later', '2099-02-01'),
      task('gewoon'),
      task('kritiek', undefined, { priority: TaskPriority.KRITIEK }),
      task('te laat', '2020-01-01'),
      task('af', '2020-01-01', { status: TaskStatus.DONE }),
      task('geannuleerd', '2020-01-01', { status: TaskStatus.CANCELLED }),
    ];
    const ids = todosOf(tasks, [lead('lead', '2099-01-01')]).map((t) => (t.kind === 'task' ? t.task.id : t.lead.id));
    expect(ids).toEqual(['te laat', 'lead', 'later', 'kritiek', 'gewoon']);
  });
});

describe('InboxTodo', () => {
  beforeEach(() => Object.assign(state, { tasks: answer([]), leads: answer([]) }));

  it('toont de eerste vijf en zegt hoeveel taken er zijn', () => {
    state.tasks = answer([task('a', '2020-01-01'), ...['b', 'c', 'd', 'e', 'f'].map((id) => task(id))]);
    const c = show();
    expect(texts(c)).toEqual(['a', 'b', 'c', 'd', 'e', 'Alle 6 open taken']);
    expect(c.querySelector('[href="/tasks?toon=open"] nldd-text-cell')?.getAttribute('supporting-text')).toBe('1 te laat');
  });

  it('verwijst niet naar alle taken als ze er al staan', () => {
    state.tasks = answer([task('a'), task('b')]);
    expect(texts(show())).toEqual(['a', 'b']);
  });

  it('zegt dat je bij bent, maar niet zolang er geladen wordt of als het mislukt', () => {
    expect(show().querySelector('nldd-inline-dialog')?.getAttribute('text')).toBe('Je bent bij');
    state.leads = answer(undefined, { isLoading: true });
    expect(show().querySelector('[slot="empty"]')?.getAttribute('text')).toBe('Kijken wat er te doen is');
    state.leads = answer(undefined, { isError: true });
    expect(show().querySelector('[slot="empty"]')).toBeNull();
  });
});
