import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders as render } from '@/test/utils';
import type { InitiatiefDetail } from '@/types';
import { fireEvent } from '@testing-library/react';
import { InitiatiefMensen } from './InitiatiefMensen';

const mutation = { mutateAsync: vi.fn(), mutate: vi.fn() };
const add = { mutateAsync: vi.fn(), mutate: vi.fn() };
vi.mock('@/hooks/useInitiatieven', () => ({
  useAddInitiatiefMember: () => add,
  useRemoveInitiatiefMember: () => mutation,
  useUpdateInitiatiefMemberRole: () => mutation,
  useAddInitiatiefEenheid: () => mutation,
  useRemoveInitiatiefEenheid: () => mutation,
  useUpdateInitiatiefEenheidRol: () => mutation,
  useInitiatiefPersonen: () => ({
    isLoading: false,
    data: [
      { id: 'a', naam: 'Persoon A', functie: 'adviseur', is_agent: false, rol: 'eigenaar', via_eenheden: ['Team X'] },
      { id: 'c', naam: 'Persoon C', is_agent: false, via_eenheden: ['Team X'] },
      { id: 'z', naam: 'Agent Z', is_agent: true, via_eenheden: ['Team X'] },
    ],
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ authenticated: false }) }));
vi.mock('@/hooks/useOpenDing', () => ({ useOpenDing: () => ({ open: vi.fn() }) }));
vi.mock('@/hooks/usePeople', () => ({ usePeople: () => ({ data: [] }) }));
vi.mock('@/hooks/useOrganisatie', () => ({ useOrganisatieFlat: () => ({ data: [] }) }));
vi.mock('./InitiatiefBelanghebbenden', () => ({ InitiatiefBelanghebbenden: () => null }));
vi.mock('@/components/common/CreatableSelect', () => ({ CreatableSelect: () => null }));

const initiatief = (access_level: string) => ({
  id: 'i',
  access_level,
  eenheden: [],
  // Persoon B is a member the list of people leaves out, such as an inactive one.
  members: [
    { person_id: 'b', person_naam: 'Persoon B', rol: 'contributor' },
    { person_id: 'a', person_naam: 'Persoon A', rol: 'eigenaar' },
  ],
}) as unknown as InitiatiefDetail;

function rows() {
  return [...document.querySelectorAll('nldd-list[accessible-label="Team van dit initiatief"] > nldd-list-item')].map((row) => ({
    naam: row.querySelector('nldd-text-cell')!.getAttribute('text'),
    acties: !!row.querySelector('[popup-type="menu"]'),
  }));
}

describe('InitiatiefMensen', () => {
  it('shows everyone once, and the members can be changed in the same list', () => {
    render(<InitiatiefMensen initiatief={initiatief('eigenaar')} />);
    expect(rows()).toEqual([
      // The only eigenaar: nothing to change.
      { naam: 'Persoon A', acties: false },
      { naam: 'Persoon B', acties: true },
      { naam: 'Persoon C', acties: true },
    ]);
  });

  it('gives someone who is here through an eenheid a role of their own', () => {
    render(<InitiatiefMensen initiatief={initiatief('eigenaar')} />);
    fireEvent(document.querySelector('nldd-menu[accessible-label="Acties voor Persoon C"] [text="Maak eigenaar"]')!, new CustomEvent('select'));
    expect(add.mutate).toHaveBeenCalledWith({ initiatiefId: 'i', personId: 'c', rol: 'eigenaar' });
  });

  it('changes nothing for someone who is no eigenaar', () => {
    render(<InitiatiefMensen initiatief={initiatief('contributor')} />);
    expect(rows().some((r) => r.acties)).toBe(false);
  });

  it('names the roles, and opens what someone does here from the menu of the row', () => {
    const onKies = vi.fn();
    render(<InitiatiefMensen initiatief={initiatief('contributor')} perPersoon={{ rollen: new Map([['a', ['Agenda', 'Techniek']]]), onKies }} />);
    const naam = document.querySelector('nldd-text-cell[text="Persoon A"]')!;
    expect(naam.getAttribute('supporting-text')).toMatch(/ · Agenda · Techniek$/);
    fireEvent(document.querySelector('nldd-menu[accessible-label="Acties voor Persoon A"] [text="Werk in dit initiatief"]')!, new CustomEvent('select'));
    expect(onKies).toHaveBeenCalledWith('a');
  });
});
