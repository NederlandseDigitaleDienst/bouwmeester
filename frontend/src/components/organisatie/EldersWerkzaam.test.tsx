import { describe, expect, it, vi } from 'vitest';
import { render } from '@/test/utils';
import { EldersWerkzaam } from './EldersWerkzaam';

const plek = (person_id: string, person_naam: string, organisatie_eenheid_naam: string) => ({
  person_id, person_naam, organisatie_eenheid_naam, organisatie_eenheid_id: organisatie_eenheid_naam,
  functie: 'Adviseur', dienstverband: 'op_opdracht', start_datum: '2026-01-01', eind_datum: null,
});
vi.mock('@/contexts/PersonDetailContext', () => ({ usePersonDetail: () => ({ openPersonDetail: vi.fn() }) }));
vi.mock('@/hooks/useSmoelenboek', () => ({ useZichtbareFotos: () => ({}) }));
vi.mock('@/hooks/usePrepare', () => ({ usePreparePerson: () => vi.fn() }));
vi.mock('@/hooks/useOrganisatie', () => ({
  useOrganisatieElders: () => ({
    data: [plek('a', 'Kim Verzonnen', 'Team Een'), plek('a', 'Kim Verzonnen', 'Team Twee'), plek('b', 'Sam Bedacht', 'Team Een')],
  }),
}));

describe('EldersWerkzaam', () => {
  it('geeft één rij per persoon, met alle teams, en telt mensen', () => {
    const { container } = render(<EldersWerkzaam eenheidId="odi" hier={new Set(['b'])} />);
    expect(container.querySelector('nldd-title')!.getAttribute('text')).toBe('In dienst, werkt elders (2, van wie 1 ook hier)');
    const regels = [...container.querySelectorAll('nldd-text-cell')].map((c) => c.getAttribute('supporting-text'));
    expect(regels).toHaveLength(2);
    expect(regels[0]).toBe('Adviseur · Team Een, Team Twee · Op opdracht');
    expect(regels[1]).toContain('Team Een · Op opdracht · Sinds');
  });
});
