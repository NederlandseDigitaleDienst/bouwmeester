import { beforeEach, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { OrgPlaatVergelijking } from '@/api/orgplaten';
import { clickNldd, getByNlddLabel, getByNlddText } from '@/test/utils';
import OrgPlaatVergelijkPage from './OrgPlaatVergelijkPage';

const getStand = vi.fn<() => Promise<OrgPlaatVergelijking>>();
const koppelVakken = vi.fn();
const neemOver = vi.fn();
vi.mock('@/api/orgplaten', () => ({
  getOrgplaatVergelijking: () => getStand(),
  koppelOrgplaatVakken: (slug: string, vakken: unknown) => koppelVakken(slug, vakken),
  neemOrgplaatOver: (slug: string, body: unknown) => neemOver(slug, body),
}));
vi.mock('@/hooks/useOrganisatie', () => ({ useOrganisatieFlat: () => ({ data: [] }) }));
vi.mock('@/hooks/useSamenwerkingsverbanden', () => ({ useSamenwerkingsverbanden: () => ({ data: [] }) }));

const keuze = (id: string, naam: string) => ({ id, naam, pad: `Ministerie / ${naam}` });
function stand(over: Partial<OrgPlaatVergelijking> = {}): OrgPlaatVergelijking {
  return {
    slug: 'nu', titel: 'Plaat nu', peildatum: '2026-10-01', kan_overnemen: true, reden: null,
    vakken: [], vervallen: [], wacht: 0, andere_naam: [], eenheid_niet_op_plaat: [], persoon_niet_op_plaat: [],
    onbekend: [{ node_id: 'x', label: 'Limonade', onder: keuze('b', 'Bessen'), suggesties: [], type_voorstel: 'team' }],
    andere_plek: [{ node_id: 'w', eenheid: keuze('w', 'Zoetwater'), naar: keuze('b', 'Bessen'), nu: 'Ministerie / Fruit' }],
    persoon_elders: [
      { node_id: 'p', person_id: 'p1', naam: 'In Huur', naar: keuze('w', 'Zoetwater'), nu: [{ id: 'pl', pad: 'Bessen' }], verhuist_van: null, ingehuurd: true },
    ],
    ...over,
  };
}

async function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/orgplaat/nu/vergelijken']}>
        <Routes>
          <Route path="/orgplaat/:slug/vergelijken" element={<OrgPlaatVergelijkPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText('Plaat nu');
}

const vink = (titel: string) =>
  act(() => {
    getByNlddText(titel).closest('nldd-list-item')!.dispatchEvent(new CustomEvent('change', { detail: { checked: true } }));
  });

beforeEach(() => {
  vi.clearAllMocks();
  getStand.mockResolvedValue(stand());
  koppelVakken.mockResolvedValue(stand({ onbekend: [] }));
  neemOver.mockResolvedValue({
    gekoppeld: 0, aangemaakt: 0, verplaatst: 1, hernoemd: 0, geplaatst: 0,
    niet_gelukt: [{ wat: 'In Huur naar Zoetwater', waarom: 'Daar heb je geen rechten voor' }],
  });
});

it('changes nothing without a tick and a confirmation', async () => {
  await open();
  clickNldd(getByNlddText('Neem wijzigingen over'));
  expect(getByNlddText('Er moet minstens één verschil aangevinkt zijn.')).toBeTruthy();
  vink('Zoetwater');
  clickNldd(getByNlddText('Neem 1 wijziging over'));
  expect(neemOver).not.toHaveBeenCalled();
});

it('takes over what is ticked and says what failed', async () => {
  await open();
  expect(getByNlddText('Komt als ingehuurd bij Ministerie / Zoetwater, en blijft bij Bessen')).toBeTruthy();
  vink('Zoetwater');
  vink('In Huur');
  clickNldd(getByNlddText('Neem 2 wijzigingen over'));
  clickNldd(getByNlddText('Neem over'));
  await waitFor(() => expect(neemOver).toHaveBeenCalled());
  expect(neemOver.mock.calls[0][1]).toMatchObject({
    verplaats: [{ eenheid_id: 'w', naar_id: 'b' }],
    hernoem: [],
    plaats: [{ person_id: 'p1', naar_id: 'w', ingehuurd: true, verhuist_van: null }],
  });
  await waitFor(() => expect(getByNlddText('Niet gelukt: In Huur naar Zoetwater')).toBeTruthy());
});

it('saves what a box stands for at once', async () => {
  await open();
  clickNldd(getByNlddLabel('Alleen tekening: Limonade'));
  await waitFor(() => expect(koppelVakken).toHaveBeenCalledWith('nu', [{ node_id: 'x', soort: 'los' }]));
  await waitFor(() => expect(screen.queryByText('Onbekende vakken (1)')).toBeNull());
});

it('only reads an older plate', async () => {
  getStand.mockResolvedValue(stand({ kan_overnemen: false, reden: 'Er is een nieuwere plaat.' }));
  await open();
  expect(getByNlddText('Er is een nieuwere plaat.')).toBeTruthy();
  expect(() => getByNlddText('Neem wijzigingen over')).toThrow();
});
