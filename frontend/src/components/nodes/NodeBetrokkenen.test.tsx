import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { ToastProvider } from '@/contexts/ToastContext';
import { renderWithProviders } from '@/test/utils';
import { NodeBetrokkenen } from './NodeBetrokkenen';

const rights = vi.hoisted(() => ({ update: false, grant: false }));
const getAssessments = vi.hoisted(() => vi.fn());

vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => rights.update }) }));
vi.mock('@/hooks/useCanGrant', () => ({ useCanGrant: () => rights.grant }));
vi.mock('@/hooks/usePeople', () => ({ usePeople: () => ({ data: [] }) }));
vi.mock('@/hooks/useSmoelenboek', () => ({ useZichtbareFotos: () => ({ data: {} }) }));
vi.mock('@/api/stakeholderAssessments', () => ({ getStakeholderAssessments: getAssessments }));
vi.mock('@/api/nodes', async (original) => ({
  ...(await original<object>()),
  getNodeStakeholders: async () => [{ id: 'r1', rol: 'eigenaar', person: { id: 'p1', naam: 'Persoon Een', is_agent: false } }],
}));

const show = async () => {
  renderWithProviders(<ToastProvider><NodeBetrokkenen nodeId="n1" /></ToastProvider>);
  await waitFor(() => expect(document.querySelector('nldd-list')).not.toBeNull());
};
const names = () => [...document.querySelectorAll('nldd-list-item-segment nldd-text-cell')].map((el) => el.getAttribute('text'));
const insides = () => document.querySelectorAll('[accessible-label^="Rol en houding van"]').length;
const buttons = () => [...document.querySelectorAll('nldd-button')].map((el) => el.getAttribute('text'));

beforeEach(() => {
  rights.update = false;
  rights.grant = false;
  getAssessments.mockResolvedValue([
    { id: 'a2', person_id: 'p2', person_naam: 'Persoon Twee', belang: 5, invloed: null, houding: 'kritisch', notitie: 'Let op' },
  ]);
});

describe('NodeBetrokkenen', () => {
  it('lists people with a role and people with only an assessment together', async () => {
    await show();
    expect(names()).toEqual(['Persoon Een', 'Persoon Twee']);
    expect(screen.getByText('Geen rol')).toBeTruthy();
  });

  it('offers a reader nothing to change', async () => {
    await show();
    expect(buttons()).not.toContain('Betrokkene toevoegen');
    // Only the one with something recorded has more to read.
    expect(insides()).toBe(1);
  });

  it('shows only the roles to who may not read belang and houding', async () => {
    rights.update = true;
    getAssessments.mockRejectedValue(new ApiError(403, 'Forbidden', ''));
    await show();
    expect(names()).toEqual(['Persoon Een']);
    expect(document.body.textContent).not.toContain('Kritisch');
    expect(buttons()).not.toContain('Betrokkene toevoegen');
    expect(insides()).toBe(0);
  });
});
