import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { ToastProvider } from '@/contexts/ToastContext';
import { renderWithProviders } from '@/test/utils';
import type { Lead, LeadColumn } from '@/types';
import { LeadKanbanBoard } from './LeadKanbanBoard';

const LEAD = {
  id: 'l1',
  title: 'Zorgtoeslag',
  stage: 'in_the_pocket',
  initiatief_id: 'i1',
  casus_id: null,
  tags: [],
  contact_names: [],
  sort_order: 0,
  attachment_count: 0,
} as unknown as Lead;
let leads: Lead[] = [];
const moveLead = vi.fn();
vi.mock('@/api/leads', async (orig) => ({
  ...(await orig<typeof import('@/api/leads')>()),
  getLeads: async () => leads,
  moveLead: (...args: unknown[]) => moveLead(...args),
  reorderLeads: vi.fn().mockResolvedValue([]),
}));
const kolom = (slug: string, name: string, i: number) =>
  ({ id: slug, slug, name, sort_order: i, color: 'neutral' }) as unknown as LeadColumn;
vi.mock('@/hooks/useLeadColumns', () => ({
  useLeadColumns: () => ({
    columns: [
      kolom('verkennen', 'Verkennen', 0),
      kolom('in_the_pocket', 'In the pocket', 1),
      kolom('done', 'Done', 2),
      kolom('koelkast', 'Koelkast', 2),
      kolom('afgewezen', 'Afgewezen', 3),
    ],
    isLoading: false,
  }),
}));
vi.mock('@/hooks/useInitiatieven', () => ({
  useInitiatieven: () => ({ data: [{ id: 'i1', casussen_enabled: true }] }),
}));
vi.mock('@/contexts/LeadDetailContext', () => ({ useLeadDetail: () => ({ openLeadDetail: vi.fn() }) }));
vi.mock('./LeadMetricsBar', () => ({ LeadMetricsBar: () => null }));
vi.mock('./LeadIntakeDialog', () => ({ LeadIntakeDialog: () => null }));

beforeAll(() => {
  const g = globalThis as unknown as { CSS?: { supports?: unknown } };
  if (typeof g.CSS?.supports !== 'function') g.CSS = { ...(g.CSS ?? {}), supports: () => false };
});

const knop = (tekst: string) => [...document.querySelectorAll('nldd-button')].find((b) => b.getAttribute('text') === tekst);

const sleepNaar = async (naam: string) => {
  const bord = await waitFor(() => {
    const b = document.querySelector('nldd-kanban');
    expect(b?.querySelector('[data-lead-id="l1"]')).toBeTruthy();
    return b!;
  });
  await act(async () => {
    const toColumn = [...bord.querySelectorAll('nldd-kanban-column')].find((k) => k.getAttribute('text') === naam)!.getAttribute('value');
    bord.dispatchEvent(new CustomEvent('move', { detail: { item: bord.querySelector('[data-lead-id="l1"]'), toColumn, toIndex: 0 } }));
  });
};

function render(lead: Lead) {
  leads = [lead];
  renderWithProviders(
    <ToastProvider>
      <LeadKanbanBoard initiatiefId="i1" />
    </ToastProvider>,
  );
}

describe('LeadKanbanBoard en de casus', () => {
  beforeEach(() => {
    moveLead.mockReset().mockResolvedValue(LEAD);
  });

  it('legt uit waarom een lead met een casus niet te verslepen is', async () => {
    render({ ...LEAD, casus_id: 'c1' });
    await sleepNaar('Verkennen');
    expect(moveLead).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Uit deze lead is een casus gestart.');
    expect(knop('Naar de casus')).toBeTruthy();
  });

  it('een lead zonder casus gaat gewoon mee', async () => {
    render(LEAD);
    await sleepNaar('Verkennen');
    expect(moveLead).toHaveBeenCalledWith('l1', 'verkennen', undefined);
  });

  it('zonder casus naar Done: uitleg in plaats van verplaatsen', async () => {
    render(LEAD);
    await sleepNaar('Done');
    expect(moveLead).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('nog geen casus gestart');
    expect(knop('Naar de casus')).toBeFalsy();
  });

  it('naar Afgewezen vraagt eerst wat eruit kwam', async () => {
    render(LEAD);
    await sleepNaar('Afgewezen');
    expect(moveLead).not.toHaveBeenCalled();
    await act(async () => {
      document.querySelector('nldd-radio-button-group')!.dispatchEvent(new CustomEvent('change', { detail: { value: 'doodgelopen' } }));
      document.querySelector('nldd-dropdown')!.dispatchEvent(new CustomEvent('change', { detail: { value: 'organisatie' } }));
      document.querySelector('nldd-multi-line-text-field')!.dispatchEvent(new CustomEvent('input', { detail: { value: 'Geen budget' } }));
    });
    await act(async () => {
      knop('Sluit lead')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(moveLead).toHaveBeenCalledWith('l1', 'afgewezen', {
      uitkomst: 'doodgelopen',
      reden: 'Geen budget',
      door: 'organisatie',
    });
  });
});
