import { waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OrganisatieEenheid, OrganisatieEenheidPersonenGroup } from '@/types';
import { ToastProvider } from '@/contexts/ToastContext';
import { renderWithProviders } from '@/test/utils';
import { OrganisatieDetail } from './OrganisatieDetail';

const groep = (naam: string, personen: string[], children: OrganisatieEenheidPersonenGroup[] = []) =>
  ({
    eenheid: { id: naam, naam, type: 'team', managers: [] },
    personen: personen.map((p) => ({ id: p, naam: `Persoon ${p}` })),
    children,
  }) as unknown as OrganisatieEenheidPersonenGroup;

const data = groep('Dienst', ['a'], [groep('Afdeling', ['b', 'c'], [groep('Team', ['c', 'd']), groep('Leeg team', [])])]);

vi.mock('@/hooks/useOrganisatie', async (original) => ({
  ...(await original<object>()),
  useOrganisatiePersonenRecursive: () => ({ data, isLoading: false }),
  useOrganisatieElders: () => ({ data: [] }),
}));

vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: (p: string) => p === 'org:read' }) }));
vi.mock('@/contexts/PersonDetailContext', () => ({ usePersonDetail: () => ({ openPersonDetail: vi.fn() }) }));
vi.mock('@/hooks/useSmoelenboek', async (original) => ({ ...(await original<object>()), useZichtbareFotos: () => ({}) }));
vi.mock('@/hooks/useOpenDing', () => ({ useOpenDing: () => ({ open: vi.fn(), intent: vi.fn(), mag: () => true }) }));

describe('wie er werkt in een eenheid', () => {
  it('zegt van een team waar het onder valt en hoeveel mensen alleen daar zitten', async () => {
    const eenheid = { id: 'Dienst', naam: 'Dienst', type: 'dienst', managers: [] } as unknown as OrganisatieEenheid;
    const { container } = renderWithProviders(<ToastProvider><OrganisatieDetail eenheid={eenheid} canEdit={false} erboven={[]} onOpen={vi.fn()} teamKoppelen={false} onTeamGekoppeld={vi.fn()} /></ToastProvider>);
    await waitFor(() => expect(container.querySelector('[text^="Afdeling ("]')).not.toBeNull());
    // Three people, one of them only in the team below.
    expect(container.querySelector('[text="Afdeling (3, van wie 1 in onderdelen)"]')).not.toBeNull();
    expect(container.querySelector('[text="Team (2)"]')).not.toBeNull();
    expect(container.textContent).toContain('Onderdeel van Afdeling');
    expect(container.textContent).not.toContain('Onderdeel van Dienst');
    expect(container.innerHTML).not.toContain('Leeg team');
  });
});
