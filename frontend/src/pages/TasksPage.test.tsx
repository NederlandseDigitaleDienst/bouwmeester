import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TasksPage } from './TasksPage';

const rights = vi.hoisted(() => ({ value: [] as string[] }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: (p: string) => rights.value.includes(p) }) }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPersonId: 'p1' }) }));
vi.mock('@/hooks/useTasks', () => ({
  useTasks: () => ({ data: [], isLoading: false, isError: false }),
  useTasksByPerson: () => ({ data: [], isLoading: false }),
}));
vi.mock('@/components/tasks/TaskView', () => ({ TaskView: ({ initialOwn }: { initialOwn?: string }) => <p>taken {initialOwn}</p> }));
vi.mock('@/components/eenheid/EenheidOverzicht', () => ({ EenheidOverzicht: () => <p>per eenheid</p> }));

const show = (path: string) => render(<MemoryRouter initialEntries={[path]}><TasksPage /></MemoryRouter>);
const tabs = () => [...document.querySelectorAll('nldd-tab-bar-item')].map((t) => t.getAttribute('text'));

describe('TasksPage', () => {
  beforeEach(() => { rights.value = ['task:read', 'org:read']; });

  it('opens on the tasks, with the overview per eenheid beside it', () => {
    show('/tasks?toon=open');
    expect(screen.getByText('taken open')).toBeTruthy();
    expect(tabs()).toEqual(['Alle taken', 'Per eenheid']);
  });

  it('opens the overview from a link, and goes back to the tasks', async () => {
    // The overview is a lazy page. act waits for it and for the effects after
    // it; findByText can be ahead of the listener on the tab bar.
    await act(async () => { show('/tasks?toon=eenheid'); });
    expect(await screen.findByText('per eenheid')).toBeTruthy();
    const item = document.querySelector('[data-tab-id="taken"]');
    // The bar appears together with the lazy overview, and listens just after that.
    await waitFor(() => {
      document.querySelector('nldd-tab-bar')!.dispatchEvent(new CustomEvent('tab-change', { detail: { item } }));
      expect(screen.getByText('taken')).toBeTruthy();
    });
  });

  it('has no overview for someone who may not see the organisation', () => {
    rights.value = ['task:read'];
    show('/tasks?toon=eenheid');
    expect(screen.getByText('taken')).toBeTruthy();
    expect(tabs()).toEqual([]);
  });
});
