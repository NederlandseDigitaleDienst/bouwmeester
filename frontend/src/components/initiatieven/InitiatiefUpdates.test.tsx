import { act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { clickNldd, renderWithProviders } from '@/test/utils';
import type { InitiatiefDetail } from '@/types';
import { InitiatiefUpdates } from './InitiatiefUpdates';

const update = (id: string, titel: string, published_at: string | null) => ({
  id, titel, published_at, body: `Tekst van ${titel}`, published_by_naam: null, vragen: [], casussen: [],
});
const vraag = (id: string, titel: string, published_at: string | null, in_gepubliceerde_update = false) => ({
  id, titel, published_at, in_gepubliceerde_update, casus_id: null, casus_titel: null,
  public_title: titel, public_answer: null, verslag_openbaar: false,
});
const casus = (id: string, titel: string) => ({
  id, titel, published_at: null, in_gepubliceerde_update: false, lessen: null,
  public_title: null, public_resultaat: null, public_lessen: null, afgerond_op: null,
});

vi.mock('@/hooks/useInitiatieven', async (echt) => ({
  ...(await echt<object>()),
  useInitiatiefUpdates: () => ({
    data: [
      update('u1', 'Oud', '2026-12-01T09:00:00Z'),
      update('u2', 'Nieuw', '2026-12-20T09:00:00Z'),
      update('u3', 'Nog niet af', null),
    ],
  }),
  useVrijgegevenVragen: () => ({ data: [] }),
  useKlaarOmTeDelen: () => ({
    data: {
      vragen: [vraag('v1', 'Al in een update', '2026-12-01T09:00:00Z', true), vraag('v2', 'Vrijgegeven', '2026-12-01T09:00:00Z')],
      casussen: [casus('c1', 'Nog binnen')],
    },
  }),
}));

const initiatief = (access_level: string) => ({ id: 'i1', naam: 'Init', access_level }) as unknown as InitiatiefDetail;

/** De titels van de rijen in een lijst, van boven naar beneden. */
const rijen = (lijst: string) =>
  [...document.querySelectorAll(`nldd-list[accessible-label^="${lijst}"] nldd-list-item`)]
    .map((rij) => rij.querySelector('nldd-text-cell')?.getAttribute('text'));

const open = (titel: string) =>
  act(async () => clickNldd(document.querySelector(`nldd-text-cell[text="${titel}"]`)!));

/** De titel van het venster dat openstaat. */
const venster = () => document.querySelector('nldd-sheet')?.getAttribute('accessible-label');

describe('InitiatiefUpdates', () => {
  it('zet het nieuwste bovenaan, en wat nog binnen is vóór wat al buiten is', () => {
    renderWithProviders(<InitiatiefUpdates initiatief={initiatief('eigenaar')} />);
    expect(rijen('Gepubliceerde updates')).toEqual(['Nieuw', 'Oud']);
    expect(rijen('Concepten')).toEqual(['Nog niet af']);
    expect(rijen('Klaar om te delen')).toEqual(['Nog binnen', 'Vrijgegeven', 'Al in een update']);
  });

  it('een gepubliceerde update opent om te lezen', async () => {
    renderWithProviders(<InitiatiefUpdates initiatief={initiatief('eigenaar')} />);
    await open('Oud');
    expect(venster()).toBe('Oud');
  });

  it('een concept opent om eraan te werken', async () => {
    renderWithProviders(<InitiatiefUpdates initiatief={initiatief('eigenaar')} />);
    await open('Nog niet af');
    expect(venster()).toBe('Update bewerken');
  });

  it('wie alleen meekijkt, leest ook een concept', async () => {
    renderWithProviders(<InitiatiefUpdates initiatief={initiatief('viewer')} />);
    await open('Nog niet af');
    expect(venster()).toBe('Nog niet af');
  });
});
