import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { clickNldd, getByNlddText } from '@/test/utils';
import type { Person } from '@/types';
import { PersonCardExpandable } from './PersonCardExpandable';

vi.mock('@/components/people/PersonDetails', () => ({ PersonDetails: () => <p>Alle gegevens</p> }));
vi.mock('@/components/common/SendMessageModal', () => ({ SendMessageModal: () => null }));
vi.mock('@/components/people/PersonAvatar', () => ({ PersonAvatar: () => null }));

const person = { id: 'p1', naam: 'Persoon Een' } as Person;

describe('PersonCardExpandable', () => {
  it('opens with the arrow, and stays open when editing', async () => {
    const edit = vi.fn();
    const { container, queryByText } = render(<PersonCardExpandable person={person} onEditPerson={edit} />);
    clickNldd(container.querySelector('nldd-icon-button')!);
    await waitFor(() => expect(queryByText('Alle gegevens')).toBeInTheDocument());
    clickNldd(getByNlddText('Bewerken'));
    expect(edit).toHaveBeenCalledWith(person);
    expect(queryByText('Alle gegevens')).toBeInTheDocument();
  });
});
