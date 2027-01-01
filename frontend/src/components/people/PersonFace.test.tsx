import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PersonFace } from './PersonFace';

vi.mock('@/contexts/PersonDetailContext', () => ({ usePersonDetail: () => ({ openPersonDetail: vi.fn() }) }));
vi.mock('@/hooks/usePrepare', () => ({ usePreparePerson: () => vi.fn() }));
vi.mock('@/components/people/PersonAvatar', () => ({ PersonAvatar: () => null }));

const mens = {
  person: { id: 'p1', naam: 'Persoon A' },
  regels: ['Team X', 'Programma Y', 'Op opdracht'],
  werktHier: 'Op opdracht',
  werkgevers: [],
  zoektekst: '',
};
const regels = (compact: boolean) =>
  [...render(<PersonFace mens={mens} compact={compact} huidig={false} />).container.querySelectorAll('nldd-text[color="secondary"]')].map((e) => e.textContent);

describe('PersonFace', () => {
  it('says on a phone too how someone works there', () => {
    expect(regels(true)).toEqual(['Team X', 'Op opdracht']);
    expect(regels(false)).toEqual(['Team X', 'Programma Y', 'Op opdracht']);
  });
});
