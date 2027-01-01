import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, render } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { clickNldd, getByNlddText } from '@/test/utils';
import { plaat, samplePlaat } from '@/components/orgplaat/fixtures';
import type { OrgPlatenResponse } from '@/types/orgplaat';
import OrgPlaatPage from './OrgPlaatPage';

const getOrgplaten = vi.fn<() => Promise<OrgPlatenResponse>>();
vi.mock('@/api/orgplaten', () => ({ getOrgplaten: () => getOrgplaten() }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ isSuperAdmin: false }) }));

function Where() {
  const loc = useLocation();
  return <output data-testid="where">{loc.pathname + loc.search}</output>;
}

function renderAt(url: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            path="/orgplaat/:slug?"
            element={
              <>
                <OrgPlaatPage />
                <Where />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function response(kanBewerken = false): OrgPlatenResponse {
  const nu = samplePlaat();
  return {
    kan_bewerken: kanBewerken,
    platen: [
      plaat({ slug: '2025-01-01', nav: 'jan 2025', titel: 'Begin 2025', nodes: nu.nodes.slice(0, 4) }),
      { ...nu, nav: 'jan 2026', titel: 'Begin 2026', zonder_plek: [{ person_id: 'x', naam: 'Persoon Z' }] },
      plaat({ slug: 'straks', soort: 'scenario', peildatum: null, nav: 'Variant 1', titel: 'Straks? · variant 1' }),
      plaat({ slug: 'scenario-twee', soort: 'scenario', peildatum: null, nav: 'Variant 2', titel: 'Straks? · variant 2' }),
    ],
  };
}

describe('OrgPlaatPage', () => {
  beforeEach(() => {
    getOrgplaten.mockReset();
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('opens on the newest dated plate and draws it', async () => {
    getOrgplaten.mockResolvedValue(response());
    const { container } = renderAt('/orgplaat');
    expect(await screen.findByRole('heading', { name: /Nu · Begin 2026/ })).toBeInTheDocument();
    const texts = [...container.querySelectorAll('svg text')].map((t) => t.textContent);
    expect(texts).toContain('Persoon C');
    expect(getByNlddText('jan 2026 (nu)').getAttribute('status')).toBe('current');
    expect(getByNlddText('Straks?')).toBeInTheDocument();
  });

  it('lists people without a place only for someone who may edit', async () => {
    getOrgplaten.mockResolvedValue(response(false));
    const first = renderAt('/orgplaat');
    await screen.findByRole('heading', { name: /Begin 2026/ });
    expect(() => getByNlddText('Zonder plek op deze plaat')).toThrow();
    first.unmount();

    getOrgplaten.mockResolvedValue(response(true));
    renderAt('/orgplaat');
    await screen.findByRole('heading', { name: /Begin 2026/ });
    expect(getByNlddText('Zonder plek op deze plaat').getAttribute('supporting-text')).toBe('Persoon Z');
  });

  it('goes to another plate through the route and keeps the choices and the svg', async () => {
    getOrgplaten.mockResolvedValue(response());
    const { container } = renderAt('/orgplaat?namen=abd');
    await screen.findByRole('heading', { name: /Begin 2026/ });
    const svg = container.querySelector('svg[role="img"]');
    clickNldd(getByNlddText('jan 2025'));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/orgplaat/2025-01-01?namen=abd'));
    expect(await screen.findByRole('heading', { name: /Begin 2025/ })).toBeInTheDocument();
    expect(container.querySelector('svg[role="img"]')).toBe(svg);
  });

  it('shows the scenario choice and the voorstel tag on a scenario', async () => {
    getOrgplaten.mockResolvedValue(response());
    renderAt('/orgplaat/scenario-twee');
    await screen.findByRole('heading', { name: /variant 2/ });
    expect(getByNlddText('voorstel')).toBeInTheDocument();
    expect(getByNlddText('Variant 1')).toBeInTheDocument();
    expect(getByNlddText('Straks?').getAttribute('status')).toBe('current');
  });

  it('shows the list from the link, with hidden names as roles', async () => {
    getOrgplaten.mockResolvedValue(response());
    const { container } = renderAt('/orgplaat/2026-01-01?weergave=lijst&namen=abd&sorteer=naam');
    await screen.findByText('4 mensen');
    const names = [...container.querySelectorAll('nldd-table-row:not([slot]) nldd-text-cell:first-child')].map((c) =>
      c.getAttribute('text'),
    );
    expect(names).toContain('Persoon A');
    expect(names).not.toContain('Persoon B');
  });

  it('keeps role, employer and place in the list on a phone, and the filters behind a button', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: query.startsWith('(max-width'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
    getOrgplaten.mockResolvedValue(response());
    const { container } = renderAt('/orgplaat/2026-01-01?weergave=lijst&werkgever=bzk');
    await screen.findByRole('heading', { name: /Begin 2026/ });
    expect(container.querySelector('nldd-table')).toBeNull();
    const row = getByNlddText('Persoon A');
    expect(row.getAttribute('supporting-text')).toMatch(/Directeur · .+/);
    expect(container.querySelector('nldd-icon-button[accessible-label="Filters (1)"]')).not.toBeNull();
  });
});
