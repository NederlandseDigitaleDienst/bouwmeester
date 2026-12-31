import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useCanGrant } from './useCanGrant';

const state = vi.hoisted(() => ({ manages: false, personId: 'p1' as string | null }));
const organisaties = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => state.manages }),
}));
vi.mock('@/contexts/CurrentPersonContext', () => ({
  useCurrentPerson: () => ({ currentPerson: state.personId ? { id: state.personId } : null }),
}));
vi.mock('@/hooks/usePeople', () => ({ usePersonOrganisaties: organisaties }));

const canGrant = (grants: Parameters<typeof useCanGrant>[0]) =>
  renderHook(() => useCanGrant(grants)).result.current;

describe('useCanGrant', () => {
  beforeEach(() => {
    state.manages = false;
    state.personId = 'p1';
    organisaties.mockImplementation((id: string | null) => ({
      data: id ? [{ organisatie_eenheid_id: 'e1' }] : undefined,
    }));
  });

  it('refuses a reader, also one who is betrokken', () => {
    expect(canGrant([])).toBe(false);
    expect(canGrant([{ rol: 'betrokken', person_id: 'p1' }])).toBe(false);
    expect(canGrant([{ rol: 'eigenaar', person_id: 'p2' }])).toBe(false);
  });

  it('allows who manages roles and who is eigenaar', () => {
    expect(canGrant([{ rol: 'eigenaar', person_id: 'p1' }])).toBe(true);
    state.manages = true;
    expect(canGrant([])).toBe(true);
  });

  it('counts an eigenaar eenheid for its members', () => {
    expect(canGrant([{ rol: 'eigenaar', eenheid_id: 'e1' }])).toBe(true);
    expect(canGrant([{ rol: 'eigenaar', eenheid_id: 'e2' }])).toBe(false);
    expect(canGrant([{ rol: 'betrokken', eenheid_id: 'e1' }])).toBe(false);
  });
});
