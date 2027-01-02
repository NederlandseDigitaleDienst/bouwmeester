import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { clickNldd, getByNlddText } from '@/test/utils';
import { samplePlaat } from '@/components/orgplaat/fixtures';
import type { StoredPlaat } from '@/components/orgplaat/editModel';
import type { OrgPlatenResponse } from '@/types/orgplaat';
import OrgPlaatEditPage from './OrgPlaatEditPage';

const getOrgplaten = vi.fn<() => Promise<OrgPlatenResponse>>();
const getOrgplaatBron = vi.fn<(slug: string) => Promise<StoredPlaat>>();
const updateOrgplaat = vi.fn<(slug: string, body: Partial<StoredPlaat>) => Promise<StoredPlaat>>();
const getOrgplaatVersies = vi.fn();
const getOrgplaatVersie = vi.fn();
vi.mock('@/api/orgplaten', () => ({
  getOrgplaatVersies: (slug: string) => getOrgplaatVersies(slug),
  getOrgplaatVersie: (slug: string, id: string) => getOrgplaatVersie(slug, id),
  getOrgplaten: () => getOrgplaten(),
  getOrgplaatBron: (slug: string) => getOrgplaatBron(slug),
  updateOrgplaat: (slug: string, body: Partial<StoredPlaat>) => updateOrgplaat(slug, body),
}));
vi.mock('@/hooks/usePeople', () => ({
  usePeople: () => ({ data: [{ id: 'z1', naam: 'Persoon Zonder' }] }),
}));
vi.mock('@/hooks/useOrganisatie', () => ({
  useOrganisatieFlat: () => ({ data: [{ id: 'e1', naam: 'Team X', type: 'team', parent_id: null }] }),
}));
vi.mock('@/hooks/useSamenwerkingsverbanden', () => ({ useSamenwerkingsverbanden: () => ({ data: [] }) }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ isSuperAdmin: false }) }));

function stored(over: Partial<StoredPlaat> = {}): StoredPlaat {
  const p = samplePlaat();
  return {
    id: p.id,
    slug: p.slug,
    soort: 'gedateerd',
    peildatum: p.peildatum,
    nav: p.nav,
    titel: p.titel,
    bijschrift: p.bijschrift,
    bijschrift_abd: null,
    viewbox_hoogte: p.viewbox_hoogte,
    layout: { nodes: p.nodes.map(({ person_id: _pid, ...n }) => n), edges: p.edges },
    kring_id: null,
    volgorde: 0,
    bevroren_at: null,
    layout_sha256: 'sha-1',
    ...over,
  };
}

function renderEditor() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/orgplaat/2026-01-01/bewerken']}>
        <Routes>
          <Route path="/orgplaat/:slug/bewerken" element={<OrgPlaatEditPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...view, qc };
}

/**
 * Pick an option in the Select with this label (a native select inside
 * nldd-dropdown), and wait for what it opens. The listener on nldd-dropdown is
 * attached in an effect, which on a busy machine can run after the heading is
 * on screen; an event before that is lost, so the pick is repeated until
 * `opent` finds something.
 */
async function choose<T>(label: string, value: string, opent: () => T): Promise<T> {
  const gevonden = await waitFor(() => {
    const field = [...document.querySelectorAll('nldd-form-field')].find((f) => f.getAttribute('label') === label);
    const select = field?.querySelector('select');
    if (!select) throw new Error(`geen select ${label}`);
    fireEvent.change(select, { target: { value } });
    return opent();
  });
  // What opened attaches its listeners in effects too.
  await act(async () => {
    await new Promise((klaar) => setTimeout(klaar, 0));
  });
  return gevonden;
}

describe('OrgPlaatEditPage', () => {
  beforeEach(() => {
    getOrgplaten.mockReset();
    getOrgplaatBron.mockReset();
    updateOrgplaat.mockReset();
    getOrgplaatVersies.mockReset().mockResolvedValue([]);
    getOrgplaatVersie.mockReset();
    const p = samplePlaat();
    getOrgplaten.mockResolvedValue({
      kan_bewerken: true,
      platen: [{ ...p, zonder_plek: [{ person_id: 'z1', naam: 'Persoon Zonder' }] }],
    });
  });

  it('adds someone without a place to a group and saves the layout', async () => {
    getOrgplaatBron.mockResolvedValue(stored());
    updateOrgplaat.mockImplementation(async (_slug, body) => ({ ...stored(), ...body }) as StoredPlaat);
    const { container } = renderEditor();
    expect(await screen.findByRole('heading', { name: 'Plaat 2026-01-01' })).toBeInTheDocument();
    // The drawing is made in an effect, which can run after the heading is on screen.
    await waitFor(() => expect(container.querySelectorAll('svg rect.box').length).toBeGreaterThan(5));
    expect(getByNlddText('Bewaar').hasAttribute('disabled')).toBe(true);

    await choose('Vak', 'team-x', () => screen.getByRole('heading', { name: 'Toevoegen aan Team X' }));
    clickNldd(getByNlddText('Persoon Zonder'));

    await waitFor(() => expect(getByNlddText('Bewaar').hasAttribute('disabled')).toBe(false));
    clickNldd(getByNlddText('Bewaar'));
    await waitFor(() => expect(updateOrgplaat).toHaveBeenCalled());
    const [slug, body] = updateOrgplaat.mock.calls[0];
    expect(slug).toBe('2026-01-01');
    const nieuw = body.layout!.nodes.find((n) => n.ref === 'person:z1')!;
    // inside Team X, as small as the names there and on the next row
    expect(nieuw.kind).toBe('mini');
    expect(nieuw.st.slice(0, 2)).toEqual([276, 300]);
    expect(body).not.toHaveProperty('correctie_notitie');
  });

  it('adds a group at the bottom, a card in it, and makes the plate taller', async () => {
    getOrgplaatBron.mockResolvedValue(stored({ viewbox_hoogte: 720 }));
    updateOrgplaat.mockImplementation(async (_slug, body) => ({ ...stored(), ...body }) as StoredPlaat);
    renderEditor();
    await screen.findByRole('heading', { name: 'Plaat 2026-01-01' });
    await choose('Vak', '', () => screen.getByRole('heading', { name: 'Vak toevoegen' }));
    clickNldd(getByNlddText('Nieuwe groep'));
    await screen.findByRole('heading', { name: 'Toevoegen aan Nieuwe groep' });
    await waitFor(() => {
      if (!screen.queryByRole('heading', { name: 'Nieuwe kaart' })) clickNldd(getByNlddText('Nieuwe kaart'));
      expect(screen.getByRole('heading', { name: 'Nieuwe kaart' })).toBeInTheDocument();
    });
    clickNldd(getByNlddText('Bewaar'));
    await waitFor(() => expect(updateOrgplaat).toHaveBeenCalled());
    const body = updateOrgplaat.mock.calls[0][1];
    const groep = body.layout!.nodes.find((n) => n.st[5] === 'Nieuwe groep')!;
    const kaart = body.layout!.nodes.find((n) => n.lines?.[0] === 'Nieuwe kaart')!;
    expect(groep.st[1]).toBe(720);
    expect(kaart.st[1]).toBe(756);
    expect(body.viewbox_hoogte).toBe(groep.st[1] + groep.st[3] + 40);
  });

  it('follows a newer state from the server, and saves on top of it', async () => {
    getOrgplaatBron
      .mockResolvedValueOnce(stored({ titel: 'Uit de cache' }))
      .mockResolvedValue(stored({ titel: 'Van een collega', layout_sha256: 'sha-2' }));
    updateOrgplaat.mockImplementation(async (_slug, body) => ({ ...stored(), ...body }) as StoredPlaat);
    const { qc } = renderEditor();
    await screen.findByRole('heading', { name: 'Uit de cache' });
    await qc.invalidateQueries();
    await screen.findByRole('heading', { name: 'Van een collega' });
    clickNldd(await choose('Vak', 'geld', () => getByNlddText('Weghalen van de plaat')));
    clickNldd(getByNlddText('Bewaar'));
    await waitFor(() => expect(updateOrgplaat).toHaveBeenCalled());
    expect(updateOrgplaat.mock.calls[0][1]).toMatchObject({ titel: 'Van een collega', basis_sha256: 'sha-2' });
  });

  it('removes a node with its lines', async () => {
    getOrgplaatBron.mockResolvedValue(stored());
    updateOrgplaat.mockImplementation(async (_slug, body) => ({ ...stored(), ...body }) as StoredPlaat);
    renderEditor();
    await screen.findByRole('heading', { name: 'Plaat 2026-01-01' });
    clickNldd(await choose('Vak', 'geld', () => getByNlddText('Weghalen van de plaat')));
    clickNldd(getByNlddText('Bewaar'));
    await waitFor(() => expect(updateOrgplaat).toHaveBeenCalled());
    const body = updateOrgplaat.mock.calls[0][1];
    expect(body.layout!.nodes.some((n) => n.id === 'geld')).toBe(false);
    expect(body.layout!.edges.some((e) => e.to === 'geld')).toBe(false);
  });

  it('leaves people and name of a team to the organisation', async () => {
    const plaat = stored({ vakken: { 'team-x': { soort: 'eenheid', id: 'e1', mensen: true } } });
    getOrgplaatBron.mockResolvedValue(plaat);
    renderEditor();
    await screen.findByRole('heading', { name: 'Plaat 2026-01-01' });
    await choose('Vak', 'team-x', () => screen.getByText('De naam en de mensen komen uit de organisatie.'));
    expect(getByNlddText('Wijzigen in de organisatie')).toBeInTheDocument();
    expect(document.querySelector('nldd-button[text="Nieuwe persoon"]')).toBeNull();
    expect(document.querySelector('nldd-button[text="Weghalen van de plaat"]')).toBeNull();
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(getByNlddText('Bewaar').hasAttribute('disabled')).toBe(true);
  });

  it('keeps a frozen plate closed for someone who is not a super admin', async () => {
    getOrgplaatBron.mockResolvedValue(stored({ bevroren_at: '2026-02-01T00:00:00Z' }));
    renderEditor();
    await screen.findByRole('heading', { name: 'Plaat 2026-01-01' });
    expect(getByNlddText('Deze plaat is bevroren')).toBeInTheDocument();
    clickNldd(await choose('Vak', 'geld', () => getByNlddText('Weghalen van de plaat')));
    expect(getByNlddText('Bewaar').hasAttribute('disabled')).toBe(true);
  });

  it('loads an earlier version, and saving it restores it with a note', async () => {
    const nu = stored();
    const oud = stored().layout;
    oud.nodes = oud.nodes.filter((n) => n.id !== 'geld');
    getOrgplaatBron.mockResolvedValue(nu);
    getOrgplaatVersies.mockResolvedValue([
      { id: 'v2', gemaakt_op: '2026-10-02T14:05:00Z', notitie: 'Geld erbij', bron: 'nldd-org', door: null },
      { id: 'v1', gemaakt_op: '2026-09-28T13:06:00Z', notitie: 'Eerste opzet', bron: 'nldd-org', door: null },
    ]);
    getOrgplaatVersie.mockResolvedValue({
      id: 'v1', gemaakt_op: '2026-09-28T13:06:00Z', notitie: 'Eerste opzet', bron: 'nldd-org', door: null,
      nav: nu.nav, titel: 'Oude titel', bijschrift: '', bijschrift_abd: null, viewbox_hoogte: 800, layout: oud,
    });
    updateOrgplaat.mockImplementation(async (_slug, body) => ({ ...nu, ...body }) as StoredPlaat);
    renderEditor();
    await screen.findByRole('heading', { name: 'Plaat 2026-01-01' });
    expect(await screen.findByText('Eerste opzet')).toBeInTheDocument();
    clickNldd(getByNlddText('Bekijken'));
    expect(await screen.findByRole('heading', { name: 'Oude titel' })).toBeInTheDocument();
    clickNldd(getByNlddText('Bewaar'));
    await waitFor(() => expect(updateOrgplaat).toHaveBeenCalled());
    const body = updateOrgplaat.mock.calls[0][1] as StoredPlaat & { notitie?: string };
    expect(body.layout.nodes.some((n) => n.id === 'geld')).toBe(false);
    expect(body.notitie).toMatch(/^Teruggezet naar 28 september 2026/);
  });
});
