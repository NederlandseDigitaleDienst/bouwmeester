import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';

import { ToastProvider } from '@/contexts/ToastContext';
import { clickNldd, renderWithProviders } from '@/test/utils';
import { TaskPriority, TaskStatus, type Task } from '@/types';
import { TaskRow } from './TaskRow';

const updateTask = vi.fn();
vi.mock('@/api/tasks', async (orig) => ({
  ...(await orig<typeof import('@/api/tasks')>()),
  updateTask: (...args: unknown[]) => updateTask(...args),
}));
vi.mock('@/contexts/OpNaamContext', async (orig) => ({
  ...(await orig<typeof import('@/contexts/OpNaamContext')>()),
  useOpNaam: () => vi.fn(),
}));

beforeAll(() => {
  const g = globalThis as unknown as { CSS?: { supports?: unknown } };
  if (typeof g.CSS?.supports !== 'function') g.CSS = { ...(g.CSS ?? {}), supports: () => false };
});

const base: Task = {
  id: 't1',
  title: 'Wet lezen',
  status: TaskStatus.OPEN,
  priority: TaskPriority.HOOG,
  created_at: '2026-11-01T00:00:00Z',
  updated_at: '2026-11-01T00:00:00Z',
};

function show(task: Partial<Task> = {}, showStatus = false) {
  const onOpen = vi.fn();
  renderWithProviders(
    <ToastProvider>
      <nldd-list>
        <TaskRow task={{ ...base, ...task }} onOpen={onOpen} showStatus={showStatus} />
      </nldd-list>
    </ToastProvider>,
  );
  const [check, open] = document.querySelectorAll<HTMLElement>('nldd-list-item-segment');
  // What stands under the title, tags by their text.
  const line = [...document.querySelector('[slot="supporting-text"]')!.childNodes]
    .map((n) => (n instanceof Element ? n.getAttribute('text') : n.textContent))
    .join('').trim();
  const status = [...document.querySelectorAll('nldd-cell > nldd-tag')].map((tag) => tag.getAttribute('text'));
  return { onOpen, check, open, line, status };
}

describe('TaskRow', () => {
  beforeEach(() => updateTask.mockReset().mockResolvedValue({ id: 't1' }));

  it('checks the task off without opening it', async () => {
    const { onOpen, check } = show();
    expect(check.getAttribute('accessible-label')).toBe('Markeer als afgerond: Wet lezen');
    clickNldd(check);
    await waitFor(() => expect(updateTask).toHaveBeenCalledWith('t1', { status: TaskStatus.DONE }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('opens the task from the rest of the row', () => {
    const { onOpen, open } = show();
    clickNldd(open);
    expect(onOpen).toHaveBeenCalledOnce();
    expect(updateTask).not.toHaveBeenCalled();
  });

  it('names only a priority that asks for attention', () => {
    expect(show().line).toBe('Hoog Nog niemand');
    document.body.innerHTML = '';
    expect(show({ priority: TaskPriority.NORMAAL }).line).toBe('Nog niemand');
  });

  it('names the status where the list is not grouped by it', () => {
    expect(show().status).toEqual([]);
    document.body.innerHTML = '';
    expect(show({}, true).status).toEqual(['Open']);
  });
});
