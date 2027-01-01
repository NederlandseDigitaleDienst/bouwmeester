import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useUIStore } from '@/store/ui';
import { AdminPage } from './AdminPage';

const can = vi.hoisted(() => ({ value: (_p: string) => true as boolean }));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    person: { managed_eenheden: [] },
    oidcConfigured: true,
    loading: false,
    viewAsNonAdmin: false,
  }),
}));
vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (p: string) => can.value(p),
    hasSystemPermission: (p: string) => can.value(p),
    hasAnyPermission: (...ps: string[]) => ps.some((p) => can.value(p)),
    isSuperAdmin: can.value('*'),
  }),
}));
vi.mock('@/components/admin/WhitelistManager', () => ({ WhitelistManager: () => <p>toegangslijst</p> }));
vi.mock('@/components/admin/KringManager', () => ({ KringManager: () => <p>kringbeheer</p> }));
vi.mock('@/components/admin/EenheidBeheerManager', () => ({ EenheidBeheerManager: () => <p>eenhedenbeheer</p> }));

function setPhone(phone: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({ matches: phone && query === '(max-width: 640px)', media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
  );
}

function open(path: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <AdminPage />
      </MemoryRouter>
    </QueryClientProvider>,
  ).container;
}

const rows = (c: HTMLElement) => [...c.querySelectorAll('nldd-list-item nldd-text-cell')].map((r) => r.getAttribute('text'));

afterEach(() => {
  vi.restoreAllMocks();
  can.value = () => true;
});

describe('AdminPage', () => {
  it('starts on a phone with a list of every section', () => {
    setPhone(true);
    const c = open('/admin');
    expect(rows(c)).toHaveLength(15);
    expect(c.querySelector('nldd-menu-bar')).toBeNull();
  });

  it('lists only the sections the person may see', () => {
    setPhone(true);
    can.value = (p) => p === 'org:manage';
    expect(rows(open('/admin'))).toEqual(['Eenheden', 'Delen', 'Reconciliatie', 'Vertrokken', 'Sync-status']);
  });

  it('shows a section on a phone as a screen of its own, with a way back', () => {
    setPhone(true);
    const c = open('/admin?tab=kringen');
    expect(c.textContent).toBe('kringbeheer');
    expect(useUIStore.getState().phoneTitle).toEqual({ title: 'Kringen', back: { text: 'Beheer', href: '/admin' } });
  });

  it('opens the first section someone may see on a wide screen', () => {
    setPhone(false);
    expect(open('/admin').textContent).toBe('toegangslijst');
    can.value = (p) => p === 'org:manage';
    const c = open('/admin');
    expect(c.textContent).toBe('eenhedenbeheer');
    expect(c.querySelectorAll('nldd-menu-bar-item')).toHaveLength(5);
  });

  it('does not show a section the person may not see', () => {
    setPhone(true);
    can.value = (p) => p === 'org:manage';
    const c = open('/admin?tab=whitelist');
    expect(c).not.toHaveTextContent('toegangslijst');
    // The index instead of an empty page.
    expect(rows(c)).toContain('Eenheden');
  });

  it.each([true, false])('does not leave the page empty for an unknown section (phone: %s)', (phone) => {
    setPhone(phone);
    const c = open('/admin?tab=bestaat-niet');
    if (phone) expect(rows(c)).toHaveLength(15);
    else expect(c).toHaveTextContent('toegangslijst');
  });
});
