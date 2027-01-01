import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { AccessRequestManager } from './AccessRequestManager';

const mutate = vi.fn();
const request = {
  id: 'r1',
  email: 'nieuw@example.com',
  naam: 'Anna van der Test',
  status: 'pending',
  requested_at: '2027-01-01T10:00:00Z',
  oude_email: 'oud@example.com',
  alleen_systeembeheerder: true,
  mogelijke_profielen: [{ id: 'p1', naam: 'Anna Test', eenheden: ['Team A'], email: 'oud@example.com' }],
};

vi.mock('@/hooks/useAdmin', () => ({
  useAccessRequests: () => ({ data: [request], refetch: vi.fn() }),
  useReviewAccessRequest: () => ({ mutate, isPending: false }),
}));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ isSuperAdmin: true }) }));
vi.mock('@/hooks/useMediaQuery', () => ({ useIsPhone: () => false }));

const press = (el: Element) => fireEvent(el, new CustomEvent('click', { bubbles: true }));

beforeEach(() => mutate.mockClear());

it('asks which profile before approving, and sends that one along', () => {
  const { container } = render(<MemoryRouter><AccessRequestManager /></MemoryRouter>);
  press(container.querySelector('[accessible-label="Goedkeuren: Anna van der Test"]')!);
  expect(mutate).not.toHaveBeenCalled();

  const approve = container.ownerDocument.querySelector('nldd-button[text="Goedkeuren"]')!;
  press(approve);
  expect(mutate).not.toHaveBeenCalled();
  expect(screen.getByText('Er moet een profiel gekozen zijn.')).toBeTruthy();

  const group = container.ownerDocument.querySelector('nldd-radio-button-group[name="profiel"]')!;
  fireEvent(group, new CustomEvent('change', { detail: { value: 'p1' } }));
  press(approve);
  expect(mutate.mock.calls[0]![0]).toEqual({ id: 'r1', action: 'approve', koppel_person_id: 'p1' });
});
