import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import type { InitiatiefDetail } from '@/types';
import { MensenEnRollen } from './MensenEnRollen';

vi.mock('./InitiatiefMensen', () => ({ InitiatiefMensen: () => <p>mensenlijst</p> }));
vi.mock('@/hooks/useInitiatiefRollen', () => ({ useInitiatiefRollen: () => ({ data: [] }) }));
vi.mock('./rollen/InitiatiefRollen', () => ({ InitiatiefRollen: () => <p>rollenscherm</p> }));

const toon = (rollen_enabled: boolean, search = '') =>
  render(
    <MemoryRouter initialEntries={[`/initiatieven/i1/mensen${search}`]}>
      <MensenEnRollen initiatief={{ id: 'i1', naam: 'Proef', rollen_enabled } as InitiatiefDetail} />
    </MemoryRouter>,
  );
const keuzes = () => [...document.querySelectorAll('nldd-segmented-control-item')].map((i) => i.getAttribute('text'));

describe('MensenEnRollen', () => {
  it('shows no roles and no choice when the initiatief does not use them', () => {
    toon(false, '?weergave=cirkel');
    expect(screen.getByText('mensenlijst')).toBeInTheDocument();
    expect(keuzes()).toEqual([]);
  });

  it('opens on the people, with the roles next to them in words', () => {
    toon(true);
    expect(screen.getByText('mensenlijst')).toBeInTheDocument();
    expect(keuzes()).toEqual(['Overzicht', 'Proef-rollen']);
  });

  it.each(['?weergave=cirkel', '?weergave=lijst', '?rol=r1', '?persoon=p1'])('opens the roles for %s', (search) => {
    toon(true, search);
    expect(screen.getByText('rollenscherm')).toBeInTheDocument();
  });
});
