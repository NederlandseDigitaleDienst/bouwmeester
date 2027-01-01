import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { TaskPriority, TaskStatus, type BacklogIssue, type Lead, type Task } from '@/types';
import { InboxTodo } from './InboxTodo';
import { todosOf } from './todo';

type Answer = { data?: unknown[]; isLoading: boolean; isError: boolean; refetch: () => void };
const state = vi.hoisted(() => ({ tasks: {} as unknown, leads: {} as unknown, vragen: {} as unknown, parts: [] as object[] }));
vi.mock('@/hooks/useCasussen', () => ({ useVragenOpNaam: () => state.vragen }));
vi.mock('@/components/admin/useAdminParts', () => ({ useAdminParts: () => ({ parts: state.parts, counting: false }) }));
vi.mock('@/components/casussen/IssueDetailModal', () => ({ IssueDetailModal: ({ issue }: { issue: BacklogIssue | null }) => <output>{issue?.title}</output> }));
vi.mock('@/hooks/useTasks', () => ({ useTasksByPerson: () => state.tasks }));
vi.mock('@/hooks/useLeads', () => ({ useLeads: () => state.leads }));
vi.mock('@/contexts/TaskDetailContext', () => ({ useTaskDetail: () => ({ openTaskDetail: vi.fn() }) }));
vi.mock('@/contexts/LeadDetailContext', () => ({ useLeadDetail: () => ({ openLeadDetail: vi.fn() }) }));
vi.mock('@/components/tasks/useTaakAfvinken', () => ({ useTaakAfvinken: () => ({ toggleDone: vi.fn() }) }));

const answer = (data?: unknown[], more: Partial<Answer> = {}): Answer => ({ data, isLoading: false, isError: false, refetch: vi.fn(), ...more });
const task = (id: string, due_date?: string, more: Partial<Task> = {}) =>
  ({ id, title: id, status: TaskStatus.OPEN, priority: TaskPriority.NORMAAL, due_date, ...more }) as Task;
const lead = (id: string, next_action_date: string) => ({ id, title: id, next_action: null, next_action_date }) as Lead;
const vraag = (id: string) => ({ id, title: id, is_onderzoeksvraag: true, casus: { title: 'Casus' } }) as BacklogIssue;
const part = (id: string, waiting: string[]) => ({ id, label: id, icon: 'users', group: 'beoordelen', count: waiting.length, waiting, failed: false });
const Address = () => <i>{useLocation().search}</i>;
const show = (more = {}) => render(<MemoryRouter><InboxTodo personId="p1" {...more} /><Address /></MemoryRouter>).container;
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
    const ids = todosOf(tasks, [lead('lead', '2099-01-01')], [vraag('vraag')]).map((t) => (t.kind === 'task' ? t.task : t.kind === 'lead' ? t.lead : t.vraag).id);
    expect(ids).toEqual(['te laat', 'lead', 'later', 'kritiek', 'vraag', 'gewoon']);
  });
});

describe('InboxTodo', () => {
  beforeEach(() => Object.assign(state, { tasks: answer([]), leads: answer([]), vragen: answer([]), parts: [] }));

  it('toont de eerste vijf, en op verzoek alles', () => {
    state.tasks = answer([task('a', '2020-01-01'), ...['b', 'c', 'd', 'e', 'f'].map((id) => task(id))]);
    const c = show();
    expect(texts(c)).toEqual(['a', 'b', 'c', 'd', 'e', 'Toon alle 6']);
    const last = [...c.querySelectorAll('nldd-list-item')].at(-1)!;
    expect(last.querySelector('nldd-text-cell')?.getAttribute('supporting-text')).toBe('1 te laat');
    act(() => void fireEvent.click(last));
    expect(texts(c)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'Toon minder']);
  });

  it('zet wat op een besluit wacht bovenaan, met naam, en linkt naar de plek zelf', () => {
    state.parts = [part('requests', ['Robin de Groot']), part('vertrokken', ['Sam Bos', 'Kim Vos']), part('placements', [])];
    state.tasks = answer([task('a')]);
    const c = show({ withoutUnit: 1, withoutPerson: 2 });
    expect([...c.querySelectorAll('nldd-list-item')].map((r) => [r.querySelector('[href]')?.getAttribute('href') ?? null, r.querySelector('nldd-text-cell')?.getAttribute('text')])).toEqual([
      ['/admin?tab=requests', 'Toegangsverzoek van Robin de Groot'],
      ['/admin?tab=vertrokken', '2 mensen zijn waarschijnlijk vertrokken'],
      ['/tasks?toon=eenheid', '2 taken in jouw eenheid zonder verantwoordelijke'],
      ['/tasks?toon=eenheid', '1 taak zonder eenheid'],
      [null, 'a'],
    ]);
    expect(c.querySelector('[text="2 mensen zijn waarschijnlijk vertrokken"] [slot="supporting-text"]')?.textContent).toBe('Sam Bos, Kim Vos');
  });

  it('opent een onderzoeksvraag ter plekke', () => {
    state.vragen = answer([vraag('Hoe lang duurt het?')]);
    const c = show();
    act(() => void fireEvent.click(c.querySelector('nldd-list-item-segment')!));
    expect(c.querySelector('output')?.textContent).toBe('Hoe lang duurt het?');
    expect(c.querySelector('i')?.textContent).toContain('vraag=');
  });

  it('zegt dat je bij bent, maar niet zolang er geladen wordt of als het mislukt', () => {
    expect(show().querySelector('nldd-inline-dialog')?.getAttribute('text')).toBe('Je bent bij');
    state.leads = answer(undefined, { isLoading: true });
    expect(show().querySelector('[slot="empty"]')?.getAttribute('text')).toBe('Kijken wat er te doen is');
    state.leads = answer(undefined, { isError: true });
    expect(show().querySelector('[slot="empty"]')).toBeNull();
  });
});
