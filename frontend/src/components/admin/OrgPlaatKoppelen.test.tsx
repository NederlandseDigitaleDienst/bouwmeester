import { expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import type { OrgPlaatNaam } from '@/api/orgplaten';
import { clickNldd, getByNlddText, renderWithProviders } from '@/test/utils';
import { OrgPlaatKoppelen } from './OrgPlaatKoppelen';

const naam = (id: string, label: string, over: Partial<OrgPlaatNaam>): OrgPlaatNaam => ({
  node_id: id, label, rol: null, platen: ['nu'], person_id: null, person_naam: null, suggesties: [], zeker: false, ...over,
});
const koppel = vi.fn();
vi.mock('@/api/orgplaten', () => ({
  getOrgplaatNamen: async () => [
    naam('a', 'Sam J.', { suggesties: [{ person_id: 'p1', naam: 'Sam Jansen' }], zeker: true }),
    naam('b', 'Bo', { suggesties: [{ person_id: 'p2', naam: 'Bo Visser' }] }),
  ],
  koppelOrgplaatNamen: async (k: unknown) => koppel(k),
}));
vi.mock('@/hooks/usePeople', () => ({ usePeople: () => ({ data: [] }) }));

it('takes over only what is certain, and can take it back', async () => {
  renderWithProviders(<OrgPlaatKoppelen />);
  await waitFor(() => getByNlddText('Neem 1 zeker voorstel over'));
  clickNldd(getByNlddText('Neem 1 zeker voorstel over'));
  await waitFor(() => getByNlddText('Maak ongedaan'));
  expect(koppel).toHaveBeenLastCalledWith({ a: 'p1' });
  clickNldd(getByNlddText('Maak ongedaan'));
  await waitFor(() => expect(koppel).toHaveBeenLastCalledWith({ a: null }));
  await waitFor(() => getByNlddText('Ongedaan gemaakt.'));
  expect(() => getByNlddText('Maak ongedaan')).toThrow();
});
