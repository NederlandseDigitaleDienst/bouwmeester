import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { ToastProvider } from '@/contexts/ToastContext';
import { clickNldd, getByNlddLabel, renderWithProviders } from '@/test/utils';
import { TaskPriority, TaskStatus, type Task } from '@/types';
import { TaskBoard } from './TaskBoard';
import { TaskCard } from './TaskCard';

/**
 * De bedrading naar de vraag "Op naam zetten?" vanuit het takenbord buiten
 * een casus en het afvinkrondje op een kaartje. De vraag zelf staat in
 * OpNaamContext.test; hier alleen of hij na opslaan met de goede taak,
 * status en het initiatief van de casus wordt aangeroepen.
 */

const updateTask = vi.fn();
vi.mock('@/api/tasks', async (orig) => ({
  ...(await orig<typeof import('@/api/tasks')>()),
  updateTask: (...args: unknown[]) => updateTask(...args),
}));

const vraagOpNaam = vi.fn();
vi.mock('@/contexts/OpNaamContext', async (orig) => ({
  ...(await orig<typeof import('@/contexts/OpNaamContext')>()),
  useOpNaam: () => vraagOpNaam,
}));

beforeAll(() => {
  const g = globalThis as unknown as { CSS?: { supports?: unknown } };
  if (typeof g.CSS?.supports !== 'function') g.CSS = { ...(g.CSS ?? {}), supports: () => false };
});

function taak(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    title: 'Wet lezen',
    status: TaskStatus.OPEN,
    priority: TaskPriority.NORMAAL,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    ...overrides,
  };
}

const metCasus = { casus: { id: 'c1', title: 'Casus', fase: 'verkennen', initiatief_id: 'i1' } };

/** Wat het bord meldt als je een kaartje in de kolom met dit label laat vallen. */
function laatVallen(taskId: string, kolom: string) {
  const doel = document.querySelector(`nldd-kanban-column[text="${kolom}"]`)!;
  const item = document.querySelector(`[data-taak-id="${taskId}"]`)!;
  act(() => {
    document
      .querySelector('nldd-kanban')!
      .dispatchEvent(new CustomEvent('move', { detail: { item, toColumn: doel.getAttribute('value') } }));
  });
}

describe('TaskBoard: slepen vraagt of de taak op naam moet', () => {
  beforeEach(() => {
    updateTask.mockReset().mockResolvedValue({ id: 't1' });
    vraagOpNaam.mockReset();
  });

  it('na opslaan, met de taak zoals hij was, de nieuwe status en het initiatief van de casus', async () => {
    const t = taak(metCasus);
    renderWithProviders(
      <ToastProvider>
        <TaskBoard tasks={[t]} onEditTask={vi.fn()} />
      </ToastProvider>,
    );
    laatVallen('t1', 'In uitvoering');
    await waitFor(() => expect(vraagOpNaam).toHaveBeenCalledOnce());
    expect(updateTask).toHaveBeenCalledWith('t1', { status: TaskStatus.IN_PROGRESS });
    expect(vraagOpNaam).toHaveBeenCalledWith(t, TaskStatus.IN_PROGRESS, 'i1');
  });

  it('buiten een casus: zonder initiatief, dan is iedereen te kiezen', async () => {
    const t = taak();
    renderWithProviders(
      <ToastProvider>
        <TaskBoard tasks={[t]} onEditTask={vi.fn()} />
      </ToastProvider>,
    );
    laatVallen('t1', 'Afgerond');
    await waitFor(() => expect(vraagOpNaam).toHaveBeenCalledWith(t, TaskStatus.DONE, undefined));
  });

  it('mislukt opslaan of dezelfde kolom: geen vraag', async () => {
    updateTask.mockRejectedValue(new Error('nee'));
    renderWithProviders(
      <ToastProvider>
        <TaskBoard tasks={[taak()]} onEditTask={vi.fn()} />
      </ToastProvider>,
    );
    laatVallen('t1', 'Open');
    laatVallen('t1', 'Afgerond');
    await waitFor(() => expect(updateTask).toHaveBeenCalledOnce());
    await act(async () => {});
    expect(vraagOpNaam).not.toHaveBeenCalled();
  });
});

describe('TaskCard: afvinken vraagt of de taak op naam moet', () => {
  beforeEach(() => {
    updateTask.mockReset().mockResolvedValue({ id: 't1' });
    vraagOpNaam.mockReset();
  });

  it('afvinken: de vraag na opslaan, met Afgerond', async () => {
    const t = taak(metCasus);
    renderWithProviders(
      <ToastProvider>
        <TaskCard task={t} />
      </ToastProvider>,
    );
    clickNldd(getByNlddLabel('Markeer als afgerond'));
    await waitFor(() => expect(vraagOpNaam).toHaveBeenCalledWith(t, TaskStatus.DONE, 'i1'));
    expect(updateTask).toHaveBeenCalledWith('t1', { status: TaskStatus.DONE });
  });

  it('terugzetten naar Te doen geeft de vraag Te doen mee, en die vraagt niets', async () => {
    const t = taak({ status: TaskStatus.DONE });
    renderWithProviders(
      <ToastProvider>
        <TaskCard task={t} />
      </ToastProvider>,
    );
    clickNldd(getByNlddLabel('Markeer als niet afgerond'));
    await waitFor(() => expect(vraagOpNaam).toHaveBeenCalledWith(t, TaskStatus.OPEN, undefined));
  });
});

describe('TaskBoard met veel taken', () => {
  const veel = [
    ...Array.from({ length: 80 }, (_, i) => taak({ id: `d${i}`, title: `Klaar ${i}`, status: TaskStatus.DONE })),
    taak({ id: 'oud' }),
  ];
  const kaartjes = (kolom: string) => document.querySelectorAll(`nldd-kanban-column[value="${kolom}"] [data-taak-id]`);

  it('toont eerst een deel, met het echte aantal erboven en een knop voor meer', () => {
    renderWithProviders(<ToastProvider><TaskBoard tasks={veel} onEditTask={vi.fn()} /></ToastProvider>);
    expect(kaartjes('done')).toHaveLength(40);
    expect(document.querySelector('nldd-kanban-column[value="done"] [slot="header"]')?.getAttribute('text')).toContain('(80)');
    clickNldd(getByNlddLabel('Meer taken tonen'));
    expect(kaartjes('done')).toHaveLength(80);
  });

  it('houdt een kaartje in beeld dat je onder de eerste veertig laat vallen', () => {
    updateTask.mockResolvedValue({});
    const bord = (tasks: Task[]) => <ToastProvider><TaskBoard tasks={tasks} onEditTask={vi.fn()} /></ToastProvider>;
    const { rerender } = renderWithProviders(bord(veel));
    laatVallen('oud', 'Afgerond');
    rerender(bord(veel.map((t) => (t.id === 'oud' ? { ...t, status: TaskStatus.DONE } : t))));
    expect(document.querySelector('nldd-kanban-column[value="done"] [data-taak-id="oud"]')).not.toBeNull();
  });
});
