import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { usePermissions } from './usePermissions';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const current = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const apiGet = vi.hoisted(() => vi.fn());

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth.value }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => current.value }));
vi.mock('@/api/client', () => ({ apiGet }));

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>;
}

describe('usePermissions', () => {
  beforeEach(() => {
    auth.value = {};
    current.value = {};
    apiGet.mockReset();
  });

  it('gives a reader only what the roles give', () => {
    auth.value = { oidcConfigured: true, person: { is_admin: false, permissions: ['node:read'] } };
    const { result } = renderHook(() => usePermissions(), { wrapper });
    expect(result.current.hasPermission('node:read')).toBe(true);
    expect(result.current.hasPermission('node:create')).toBe(false);
    expect(result.current.hasAnyPermission('node:create', 'node:delete')).toBe(false);
  });

  it('gives an admin everything, like the backend', () => {
    auth.value = { oidcConfigured: true, person: { is_admin: true, permissions: [] } };
    const { result } = renderHook(() => usePermissions(), { wrapper });
    expect(result.current.hasPermission('samenwerkingsverband:delete')).toBe(true);
  });

  it('lets the maker delete what belongs to no eenheid', () => {
    auth.value = {
      oidcConfigured: true,
      person: { id: 'ik', is_admin: false, permissions: ['node:create'] },
    };
    const { canDeleteOf } = renderHook(() => usePermissions(), { wrapper }).result.current;
    expect(canDeleteOf('node', 'ik', null)).toBe(true);
    expect(canDeleteOf('node', 'ander', null)).toBe(false);
    expect(canDeleteOf('node', null, null)).toBe(false);
    expect(canDeleteOf('node', 'ik', 'eenheid')).toBe(false);
  });

  it('gives everything in dev mode until a person is picked', async () => {
    auth.value = { oidcConfigured: false };
    const { result, rerender } = renderHook(() => usePermissions(), { wrapper });
    expect(result.current.hasPermission('node:create')).toBe(true);

    apiGet.mockResolvedValue({ roles: [], permissions: ['node:read'] });
    current.value = { currentPerson: { id: 'p1' } };
    rerender();
    await waitFor(() => expect(result.current.hasPermission('node:read')).toBe(true));
    expect(result.current.hasPermission('node:create')).toBe(false);
  });
});
