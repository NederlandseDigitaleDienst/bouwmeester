import { act, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiPost, apiPut } from '@/api/client';
import { queryKeys } from '@/hooks/queryKeys';
import type { PersonOrganisatie } from '@/types';
import { todayISO } from '@/utils/dates';
import { PlaatsingModal } from './PlaatsingModal';

vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showError: vi.fn() }) }));
vi.mock('@/api/client', async (original) => ({
  ...(await original<typeof import('@/api/client')>()),
  apiGet: () => new Promise(() => {}),
  apiPost: vi.fn(() => Promise.resolve({})),
  apiPut: vi.fn(() => Promise.resolve({})),
}));

const plaatsing: PersonOrganisatie = {
  id: 'pl', person_id: 'p', organisatie_eenheid_id: 'team', organisatie_eenheid_naam: 'Team',
  dienstverband: 'op_opdracht', werkgever_eenheid_id: 'odi', werkgever_naam: 'ODI',
  functietitel: 'adviseur', start_datum: '2026-01-01', eind_datum: null,
};

let client: QueryClient;
beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(queryKeys.people.organisaties('p', true), [plaatsing]);
});

const toon = (props: Partial<React.ComponentProps<typeof PlaatsingModal>>) =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <PlaatsingModal open onClose={vi.fn()} person={{ id: 'p', naam: 'Persoon' }} {...props} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const klik = async (tekst: string) => {
  await act(async () => {
    document.querySelector(`nldd-button[text="${tekst}"]`)!.dispatchEvent(new CustomEvent('click', { bubbles: true }));
  });
};
const kiesDienstverband = (value: string) =>
  act(() => {
    const dropdown = document.querySelector('nldd-form-field[label="Dienstverband"] nldd-dropdown')!;
    dropdown.dispatchEvent(new CustomEvent('change', { detail: { value } }));
  });
const werkgeverVeld = () => document.querySelector('nldd-form-field[label="In dienst bij"]');

describe('PlaatsingModal', () => {
  it('starts a next placement from the employer that is known', async () => {
    toon({ eenheid: { id: 'ander', naam: 'Ander team' } });
    await klik('Voeg toe');
    expect(apiPost).toHaveBeenCalledWith('/api/people/p/organisaties', {
      organisatie_eenheid_id: 'ander', dienstverband: 'op_opdracht', werkgever_eenheid_id: 'odi',
      functietitel: null, start_datum: todayISO(), eind_datum: null,
    });
  });

  it('drops the other employer for who is in dienst here', async () => {
    toon({ plaatsing });
    expect(werkgeverVeld()).not.toBeNull();
    kiesDienstverband('in_dienst');
    expect(werkgeverVeld()).toBeNull();
    await klik('Bewaar');
    expect(apiPut).toHaveBeenCalledWith('/api/people/p/organisaties/pl', {
      dienstverband: 'in_dienst', werkgever_eenheid_id: null, functietitel: 'adviseur', start_datum: '2026-01-01', eind_datum: null,
    });
  });

  it('refuses an end before the start', async () => {
    toon({ plaatsing: { ...plaatsing, eind_datum: '2025-12-31' } });
    await klik('Bewaar');
    expect(apiPut).not.toHaveBeenCalled();
    expect(document.body.innerHTML).toContain('De einddatum ligt voor de startdatum.');
  });
});
