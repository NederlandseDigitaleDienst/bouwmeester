import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { InitiatiefDetail } from '@/types';
import { InitiatiefInstellingen } from './InitiatiefInstellingen';

vi.mock('@/hooks/useInitiatieven', () => ({
  useUpdateInitiatief: () => ({ mutate: vi.fn() }),
  useUpdateInitiatiefSettings: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock('@/hooks/useCasusSoorten', () => ({ useCasusSoorten: () => ({ data: [] }) }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ isSuperAdmin: false }) }));

const show = (more: Partial<InitiatiefDetail>) => {
  const initiatief = { id: 'i1', naam: 'Proef', slug: 'proef', access_level: 'eigenaar', ...more } as InitiatiefDetail;
  return render(<MemoryRouter><InitiatiefInstellingen initiatief={initiatief} /></MemoryRouter>).container;
};
const koppen = (c: HTMLElement) => [...c.querySelectorAll('nldd-title')].map((t) => t.getAttribute('text'));
const blokken = (c: HTMLElement) => [...c.querySelectorAll('nldd-title-cell')].map((t) => t.getAttribute('text'));

describe('InitiatiefInstellingen', () => {
  it('zet de instellingen per onderwerp bij elkaar', () => {
    const c = show({ casussen_enabled: true, rollen_enabled: true });
    expect(koppen(c)).toEqual(['Algemeen', 'Beleid', 'Mattermost', 'Leads', 'Casussen', 'Rollen']);
    expect(blokken(c)).toEqual([
      'Naam en beschrijving', 'Publieke pagina',
      'Zoektermen', 'Uitleg voor de beoordeling', 'Kanalen',
      'Fases van een lead', 'Aanpak en scores',
      'Werken met casussen', 'Fases van een casus', 'Casus starten', 'Definition of Done', 'Casussoorten', 'Ritme',
      'Werken met rollen', 'Importeren en exporteren',
    ]);
  });

  it('laat van wat uit staat alleen de schakelaar zien', () => {
    expect(blokken(show({})).slice(7)).toEqual(['Werken met casussen', 'Werken met rollen']);
  });

  it('geeft een bijdrager alleen wat die mag wijzigen', () => {
    expect(blokken(show({ access_level: 'contributor', rollen_enabled: true, casussen_enabled: true }))).toEqual([
      'Naam en beschrijving', 'Zoektermen', 'Uitleg voor de beoordeling', 'Kanalen', 'Importeren en exporteren',
    ]);
    expect(koppen(show({ access_level: 'contributor' }))).toEqual(['Algemeen', 'Beleid', 'Mattermost']);
  });
});
