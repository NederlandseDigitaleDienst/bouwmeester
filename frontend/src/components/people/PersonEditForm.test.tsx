import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryKeys } from '@/hooks/queryKeys';
import type { Person } from '@/types';
import { PersonEditForm } from './PersonEditForm';

vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ isSuperAdmin: true, hasPermission: () => true }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showError: vi.fn() }) }));
vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  apiGet: () => new Promise(() => {}),
}));

const persoon = (id: string, naam: string, extra: Partial<Person> = {}) =>
  ({ id, naam, is_active: true, is_agent: false, emails: [], phones: [], ...extra }) as unknown as Person;

const naamVeld = () =>
  [...document.querySelectorAll<HTMLElement & { value: string }>('nldd-form-field[label="Naam"] nldd-text-field')][0];

function typ(value: string) {
  act(() => {
    naamVeld().dispatchEvent(new CustomEvent('input', { detail: { value }, bubbles: true }));
  });
}

let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
});

const view = (editData: Person | null, defaultIsAgent = false) => (
  <QueryClientProvider client={client}>
    <MemoryRouter>
      <PersonEditForm open onClose={vi.fn()} onSubmit={vi.fn()} editData={editData} defaultIsAgent={defaultIsAgent} />
    </MemoryRouter>
  </QueryClientProvider>
);

describe('PersonEditForm', () => {
  it('keeps what was typed when the list of people refreshes', () => {
    const jan = persoon('1', 'Jan');
    client.setQueryData(queryKeys.people.all, [jan]);
    const { rerender } = render(view(jan));
    typ('Jan de Vries');

    const ververst = persoon('1', 'Jan', { last_seen_at: '2026-12-31T10:00:00Z' });
    act(() => void client.setQueryData(queryKeys.people.all, [ververst]));
    rerender(view(ververst));
    expect(naamVeld().getAttribute('value')).toBe('Jan de Vries');

    rerender(view(persoon('2', 'Piet')));
    expect(naamVeld().getAttribute('value')).toBe('Piet');
  });

  it('suggests a free name for an agent, but not over a typed one', () => {
    client.setQueryData(queryKeys.people.all, [persoon('1', 'Dreverhaven', { is_agent: true })]);
    render(view(null, true));
    expect(naamVeld().getAttribute('value')).toBe('Katadreuffe');
    typ('Eigen naam');
    act(() => void client.setQueryData(queryKeys.people.all, []));
    expect(naamVeld().getAttribute('value')).toBe('Eigen naam');
  });
});
