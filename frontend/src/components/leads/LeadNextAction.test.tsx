import { useState } from 'react';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { waitFor } from '@testing-library/react';

import { clickNldd, renderWithProviders } from '@/test/utils';
import { ToastProvider } from '@/contexts/ToastContext';
import { LeadNextAction } from './LeadNextAction';

const updateLead = vi.fn(async (..._args: unknown[]) => ({ id: 'l1' }));
vi.mock('@/api/leads', async (orig) => ({
  ...(await orig<typeof import('@/api/leads')>()),
  updateLead: (...args: unknown[]) => updateLead(...args),
}));

beforeAll(() => {
  const g = globalThis as unknown as { CSS?: { supports?: unknown } };
  if (typeof g.CSS?.supports !== 'function') g.CSS = { ...(g.CSS ?? {}), supports: () => false };
});

const button = (text: string) => document.querySelector(`nldd-button[text="${text}"]`);

function Host({ action, date }: { action: string | null; date: string | null }) {
  const [editing, setEditing] = useState(false);
  return (
    <LeadNextAction
      lead={{ id: 'l1', next_action: action, next_action_date: date }}
      editing={editing}
      onEditingChange={setEditing}
    />
  );
}

describe('LeadNextAction', () => {
  it('saves only the action and its date, and closes the fields', async () => {
    renderWithProviders(<ToastProvider><Host action="Terugbellen" date="2027-02-01" /></ToastProvider>);
    clickNldd(button('Aanpassen')!);
    await waitFor(() => expect(document.querySelector('form')).not.toBeNull());
    document.querySelector('form')!.requestSubmit();
    await waitFor(() =>
      expect(updateLead).toHaveBeenCalledWith('l1', { next_action: 'Terugbellen', next_action_date: '2027-02-01' }),
    );
    await waitFor(() => expect(document.querySelector('form')).toBeNull());
  });

  it('offers to add one when there is none', () => {
    renderWithProviders(<ToastProvider><Host action={null} date={null} /></ToastProvider>);
    expect(button('Toevoegen')).not.toBeNull();
    expect(document.body.textContent).toContain('Nog niets afgesproken');
  });
});
