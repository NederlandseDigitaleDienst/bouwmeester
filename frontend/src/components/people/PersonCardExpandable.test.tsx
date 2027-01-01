import { act, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Person } from '@/types';
import { PersonCardExpandable } from './PersonCardExpandable';

vi.mock('@/components/common/SendMessageModal', () => ({
  SendMessageModal: ({ open }: { open: boolean }) => (open ? <p>bericht open</p> : null),
}));
vi.mock('@/components/people/PersonAvatar', () => ({ PersonAvatar: () => null }));
vi.mock('@/components/people/PersonDetails', () => ({ PersonDetails: () => <p>details</p> }));

const persoon = { id: 'p', naam: 'Persoon', is_agent: false, emails: [], phones: [] } as unknown as Person;
const klik = (selector: string) =>
  act(() => {
    document.querySelector(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
  });

describe('PersonCardExpandable', () => {
  it('its buttons work and do not fold the card', () => {
    const onEdit = vi.fn();
    const { queryByText } = render(<PersonCardExpandable person={persoon} onEditPerson={onEdit} />);
    klik('nldd-button[text="Bericht"]');
    expect(queryByText('bericht open')).not.toBeNull();
    expect(queryByText('details')).toBeNull();

    klik('nldd-icon-button');
    expect(queryByText('details')).not.toBeNull();
    klik('nldd-button[text="Bewerken"]');
    expect(onEdit).toHaveBeenCalledWith(persoon);
    expect(queryByText('details')).not.toBeNull();
  });

  it('says who employs someone, where that is not the eenheid', () => {
    const { queryByText } = render(
      <PersonCardExpandable person={{ ...persoon, dienstverband: 'op_opdracht', werkgever_naam: 'ODI' }} />,
    );
    expect(queryByText('Op opdracht vanuit ODI')).not.toBeNull();
  });
});
