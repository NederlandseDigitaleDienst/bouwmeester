import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { AdminPage } from './AdminPage';

const can = vi.hoisted(() => ({
  value: (_p: string) => true as boolean,
  /** Permissions that hold for one ministry only. */
  scoped: [] as string[],
  managed: [] as { id: string }[],
}));
const waiting = vi.hoisted(() => ({ requests: [] as unknown[], doubles: [] as unknown[], proposals: [] as unknown[] }));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    person: {},
    oidcConfigured: true,
    loading: false,
    viewAsNonAdmin: false,
  }),
}));
vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (p: string) => can.value(p),
    hasSystemPermission: (p: string) => can.value(p) && !can.scoped.includes(p),
    hasAnyPermission: (...ps: string[]) => ps.some((p) => can.value(p)),
    isSuperAdmin: can.value('*'),
    leadsAnEenheid: can.managed.length > 0,
  }),
}));
vi.mock('@/hooks/useAdmin', async (original) => ({
  ...(await original<object>()),
  useAccessRequests: () => ({ data: waiting.requests, isLoading: false, isLoadingError: false }),
}));
vi.mock('@/hooks/useOrgPlacements', async (original) => ({
  ...(await original<object>()),
  usePendingPlacements: () => ({ data: [], isLoading: false, isLoadingError: false }),
}));
vi.mock('@/api/organisatieVoorstellen', () => ({ getVoorstellen: async () => waiting.proposals }));
vi.mock('@/api/vertrek', () => ({ getVertrokken: async () => [] }));
vi.mock('@/api/reconciliation', () => ({ listReconciliations: async () => waiting.doubles }));
vi.mock('@/api/syncStatus', () => ({ getSyncStatus: async () => ({ sources: [] }) }));

vi.mock('@/components/admin/AccessRequestManager', () => ({ AccessRequestManager: () => <p>verzoeken</p>, AccessRequestHistory: () => <p>eerdere</p> }));
vi.mock('@/components/admin/PlacementRequestManager', () => ({ PlacementRequestManager: () => <p>teamverzoeken</p> }));
vi.mock('@/components/admin/VoorstellenManager', () => ({ VoorstellenManager: () => <p>voorstellen</p> }));
vi.mock('@/components/admin/ReconciliationManager', () => ({ ReconciliationManager: () => <p>dubbele</p> }));
vi.mock('@/components/admin/VertrokkenManager', () => ({ VertrokkenManager: () => <p>vertrokken</p> }));
vi.mock('@/components/admin/WhitelistManager', () => ({ WhitelistManager: () => <p>toegangslijst</p> }));
vi.mock('@/components/admin/RoleManager', () => ({ RoleManager: () => <p>gebruikers</p> }));
vi.mock('@/components/admin/EenheidBeheerManager', () => ({ EenheidBeheerManager: () => <p>eenhedenbeheer</p> }));
vi.mock('@/components/admin/SystemSummary', () => ({ SystemSummary: () => <p>stand</p> }));
vi.mock('@/components/admin/SystemInfo', () => ({ SystemInfo: () => <p>systeem</p> }));

function setPhone(phone: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({ matches: phone && query === '(max-width: 640px)', media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
  );
}

function Address() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

function open(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AdminPage />
        <Address />
      </MemoryRouter>
    </QueryClientProvider>,
  ).container;
}

const rows = (c: HTMLElement) => [...c.querySelectorAll('nldd-list-item nldd-text-cell')].map((r) => r.getAttribute('text'));
const parts = (c: HTMLElement) => [...c.querySelectorAll('nldd-segmented-control-item')].map((r) => r.getAttribute('text'));

afterEach(() => {
  vi.restoreAllMocks();
  can.value = () => true;
  can.scoped = [];
  can.managed = [];
  waiting.requests = [];
  waiting.doubles = [];
  waiting.proposals = [];
});

describe('AdminPage', () => {
  it('starts on a phone with every part, and only what waits under "Te beoordelen"', () => {
    setPhone(true);
    waiting.requests = [{}, {}];
    const c = open('/admin');
    expect(rows(c)).toEqual([
      'Toegangsverzoeken',
      'Gebruikers', 'Toegang', 'Eerdere verzoeken', 'API-sleutels',
      'Eenheden', 'Samenvoegen', 'Delen', 'Bronnen',
      'Koppelingen', 'Verbindingsregels',
      'Auditlog',
    ]);
    expect(c).toHaveTextContent(/^stand/);
    expect(c.querySelector('nldd-badge')?.getAttribute('number')).toBe('2');
    expect(c.querySelector('nldd-segmented-control')).toBeNull();
  });

  it('opens what waits first on a wide screen', async () => {
    setPhone(false);
    waiting.doubles = [{}];
    const c = open('/admin');
    await waitFor(() => expect(c).toHaveTextContent('dubbele'));
  });

  it('says so when nothing waits', async () => {
    setPhone(false);
    const c = open('/admin');
    await waitFor(() => expect(c.innerHTML).toContain('Niets te beoordelen'));
  });

  it('keeps a part that a notification links to, also when nothing waits there any more', async () => {
    setPhone(false);
    expect(open('/admin?tab=vertrokken')).toHaveTextContent('vertrokken');
    expect(open('/admin?tab=requests')).toHaveTextContent('verzoeken');
  });

  it.each([
    ['kringen', 'eenhedenbeheer', 'tab=eenheden'],
    ['database', 'systeem', 'tab=system'],
  ])('sends the old tab %s to its new place', (tab, text, address) => {
    setPhone(false);
    const c = open(`/admin?tab=${tab}`);
    expect(c).toHaveTextContent(text);
    expect(c.querySelector('output')).toHaveTextContent(`/admin?${address}`);
  });

  it('gives who leads an eenheid the teamverzoeken, without anything around it', () => {
    can.value = () => false;
    can.managed = [{ id: 'e1' }];
    for (const phone of [true, false]) {
      setPhone(phone);
      const c = open('/admin');
      expect(c).toHaveTextContent('teamverzoeken');
      expect(c.querySelector('nldd-tab-bar, nldd-segmented-control, nldd-list')).toBeNull();
    }
  });

  it('shows proposals to who leads an eenheid only while some were handed over', async () => {
    setPhone(false);
    can.value = () => false;
    can.managed = [{ id: 'e1' }];
    waiting.proposals = [{ person_naam: 'Kim Verzonnen', ligt_bij: null }];
    const c = open('/admin');
    await waitFor(() => expect(c).toHaveTextContent('voorstellen'));
  });

  it('keeps what is with someone else within reach, without counting it', async () => {
    setPhone(true);
    waiting.proposals = [{ person_naam: 'Kim Verzonnen', ligt_bij: { id: 'p', naam: 'Sam Bedacht' } }];
    const c = open('/admin');
    await waitFor(() => expect(rows(c)).toContain('Voorstellen'));
    expect(c.querySelector('nldd-badge')).toBeNull();
  });

  it('does not offer an administrator of one ministry what counts for the whole system', () => {
    setPhone(false);
    can.value = (p) => ['whitelist:manage', 'org:manage', 'people:assign_role', 'audit:read'].includes(p);
    can.scoped = ['whitelist:manage', 'org:manage', 'people:assign_role', 'audit:read'];
    expect(parts(open('/admin?tab=eenheden'))).toEqual(['Eenheden', 'Delen']);
    expect(open('/admin?tab=whitelist')).not.toHaveTextContent('toegangslijst');
  });

  it('shows the index instead of a part the person may not see', () => {
    setPhone(true);
    can.value = (p) => p === 'org:manage';
    const c = open('/admin?tab=whitelist');
    expect(c).not.toHaveTextContent('toegangslijst');
    expect(rows(c)).toEqual(['Eenheden', 'Samenvoegen', 'Delen', 'Bronnen']);
  });

  it('sends away who has nothing to do here', () => {
    setPhone(false);
    can.value = () => false;
    expect(open('/admin').querySelector('output')).toHaveTextContent(/^\/$/);
  });
});
