import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { TasksPage } from './TasksPage';

const me = vi.hoisted(() => ({ value: 'p1' as string | null }));
const rights = vi.hoisted(() => ({ value: [] as string[] }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: (p: string) => rights.value.includes(p) }) }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPersonId: me.value }) }));
vi.mock('@/hooks/useTasks', () => ({
  useTasks: () => ({ data: [], isLoading: false, isError: false }),
  useTasksByPerson: () => ({ data: [], isLoading: false }),
}));
vi.mock('@/components/tasks/TaskView', () => ({ TaskView: ({ own }: { own?: string }) => <p>{own ? `mijn ${own}` : 'alle'}</p> }));
vi.mock('@/components/eenheid/EenheidOverzicht', () => ({ EenheidOverzicht: () => <p>per eenheid</p> }));

const show = (path: string) => render(<MemoryRouter initialEntries={[path]}><TasksPage /></MemoryRouter>);
const tabs = () => [...document.querySelectorAll('nldd-segmented-control-item')].map((t) => t.getAttribute('text'));

describe('TasksPage', () => {
  beforeEach(() => { rights.value = ['task:read', 'org:read']; me.value = 'p1'; });

  it.each([
    ['/tasks', 'mijn open'],
    ['/tasks?toon=open', 'mijn open'],
    ['/tasks?toon=te-laat', 'mijn te-laat'],
    ['/tasks?toon=alle', 'alle'],
  ])('%s shows %s', (path, text) => {
    show(path);
    expect(screen.getByText(text)).toBeTruthy();
    expect(tabs()).toEqual(['Mijn taken', 'Alle taken', 'Per eenheid']);
  });

  it('starts with all tasks while nobody is picked', () => {
    me.value = null;
    show('/tasks');
    expect(screen.getByText('alle')).toBeTruthy();
    expect(tabs()).toEqual(['Alle taken', 'Per eenheid']);
  });

  it('opens the overview from a link, and goes back to the tasks', async () => {
    // The overview is a lazy page. act waits for it and for the effects after
    // it; findByText can be ahead of the listener on the switch.
    await act(async () => { show('/tasks?toon=eenheid'); });
    expect(await screen.findByText('per eenheid')).toBeTruthy();
    // The bar appears together with the lazy overview, and listens just after that.
    await waitFor(() => {
      document.querySelector('nldd-segmented-control')!.dispatchEvent(new CustomEvent('change', { detail: { value: 'mijn' } }));
      expect(screen.getByText('mijn open')).toBeTruthy();
    });
  });

  it('has no overview for someone who may not see the organisation', () => {
    rights.value = ['task:read'];
    show('/tasks?toon=eenheid');
    expect(screen.getByText('mijn open')).toBeTruthy();
    expect(tabs()).toEqual(['Mijn taken', 'Alle taken']);
  });
});
