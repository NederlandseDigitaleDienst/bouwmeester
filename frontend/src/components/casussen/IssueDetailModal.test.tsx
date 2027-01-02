import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import { act, waitFor } from '@testing-library/react';

import { ToastProvider } from '@/contexts/ToastContext';
import { InitiatiefIdContext } from '@/hooks/useInitiatiefPersonOptions';
import { kiesIn, openKeuzes, renderWithProviders, waardeKnop } from '@/test/utils';
import { IssueStatus, type BacklogIssue } from '@/types';
import { IssueDetailModal } from './IssueDetailModal';

const updateIssue = vi.fn();
const deleteIssue = vi.fn();
vi.mock('@/hooks/useOpenDing', () => ({ useOpenDing: () => ({ open: vi.fn(), isOpen: () => false }), useGaNaar: () => vi.fn() }));
vi.mock('@/hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: () => true }) }));
vi.mock('@/contexts/TaskDetailContext', () => ({ useTaskDetail: () => ({ openTaskDetail: vi.fn() }) }));
vi.mock('@/api/issues', async (orig) => ({
  ...(await orig<typeof import('@/api/issues')>()),
  updateIssue: (...args: unknown[]) => updateIssue(...args),
  deleteIssue: (...args: unknown[]) => deleteIssue(...args),
}));
vi.mock('@/api/casussen', async (orig) => ({
  ...(await orig<typeof import('@/api/casussen')>()),
  getCasus: async () => ({ id: 'c1', title: 'Zorgtoeslag', dod_items: ['Demo gegeven', 'Verslag af'] }),
  getCasussen: async () => [
    { id: 'c1', title: 'Zorgtoeslag', initiatief_id: 'i1' },
    { id: 'c2', title: 'Subsidieregels', initiatief_id: 'i1' },
    { id: 'c3', title: 'Elders', initiatief_id: 'i2' },
  ],
}));
vi.mock('@/api/initiatieven', async (orig) => ({
  ...(await orig<typeof import('@/api/initiatieven')>()),
  getInitiatiefPersonen: async () => [{ id: 'p1', naam: 'Lid Een', is_agent: false }],
}));

beforeAll(() => {
  const g = globalThis as unknown as { CSS?: { supports?: unknown } };
  if (typeof g.CSS?.supports !== 'function') g.CSS = { ...(g.CSS ?? {}), supports: () => false };
});

const ISSUE = {
  id: 'is1',
  casus_id: 'c1',
  casus: { id: 'c1', title: 'Zorgtoeslag', fase: 'start' },
  title: 'Werkt het?',
  toelichting: '<p>Inclusief het koppelen van data</p>',
  status: IssueStatus.OPEN,
  is_onderzoeksvraag: true,
  assignee_id: null,
  assignee: null,
  sort_order: 0,
  dod_checked: [],
  tasks: [],
  created_at: '2026-10-28T10:00:00Z',
} as unknown as BacklogIssue;

function renderPaneel(onClose = vi.fn()) {
  renderWithProviders(
    <ToastProvider>
      <InitiatiefIdContext.Provider value="i1">
        <IssueDetailModal issue={ISSUE} onClose={onClose} />
      </InitiatiefIdContext.Provider>
    </ToastProvider>,
  );
  return onClose;
}

const keuzes = async (label: string) => (await openKeuzes(label)).map((o) => o.getAttribute('text'));

const knoppen = (tekst: string) => [...document.querySelectorAll('nldd-button')].filter((b) => b.getAttribute('text') === tekst);
const klik = async (el: Element) => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
};

describe('IssueDetailModal', () => {
  beforeEach(() => {
    updateIssue.mockReset().mockResolvedValue({ ...ISSUE });
    deleteIssue.mockReset().mockResolvedValue(undefined);
  });

  it('toont de toelichting en slaat een keuze meteen op', async () => {
    renderPaneel();
    expect(document.querySelector('nldd-title[text="Toelichting"], nldd-form-field[label="Toelichting"]')).toBeTruthy();
    await waitFor(async () => expect(await keuzes('Verantwoordelijke')).toContain('Lid Een'));
    await kiesIn('Verantwoordelijke', 'Lid Een');
    expect(updateIssue).toHaveBeenCalledWith(expect.objectContaining({ casus_id: 'c1' }), 'is1', { assignee_id: 'p1' });
  });

  it('biedt alleen casussen van hetzelfde initiatief en verhuist met casus_id', async () => {
    renderPaneel();
    await waitFor(() => expect(waardeKnop('Casus')).toBeTruthy());
    // De eigen casus vooraan, met de weg daarheen eronder.
    expect(await keuzes('Casus')).toEqual(['Zorgtoeslag', 'Geen casus, vraag van het initiatief', 'Subsidieregels']);
    expect(document.querySelector('nldd-menu-item[text="Bekijk Zorgtoeslag"]')).toBeTruthy();
    await kiesIn('Casus', 'Subsidieregels');
    expect(updateIssue).toHaveBeenCalledWith(expect.objectContaining({ casus_id: 'c1' }), 'is1', { casus_id: 'c2' });
  });

  it('haalt de vraag uit de casus naar het initiatief', async () => {
    renderPaneel();
    await waitFor(() => expect(waardeKnop('Casus')).toBeTruthy());
    await kiesIn('Casus', 'Geen casus, vraag van het initiatief');
    expect(updateIssue).toHaveBeenCalledWith(expect.objectContaining({ casus_id: 'c1' }), 'is1', { casus_id: null });
  });

  it('het vinkje maakt er geen onderzoeksvraag van', async () => {
    renderPaneel();
    const vinkje = document.querySelector('nldd-checkbox-field[label="Dit is geen onderzoeksvraag"]')!;
    await act(async () => {
      vinkje.dispatchEvent(new CustomEvent('change', { detail: { checked: true } }));
    });
    expect(updateIssue).toHaveBeenCalledWith(expect.objectContaining({ casus_id: 'c1' }), 'is1', { is_onderzoeksvraag: false });
  });

  it('afgerond kiezen loopt via de DoD', async () => {
    const onClose = renderPaneel();
    await kiesIn('Status', 'Afgerond');
    // Eerst de checklist, nog geen status naar de backend.
    expect(updateIssue).not.toHaveBeenCalled();
    await waitFor(() => expect(document.querySelector('nldd-checkbox-field[label="Demo gegeven"]')).toBeTruthy());
    const eis = document.querySelector('nldd-checkbox-field[label="Demo gegeven"]')!;
    await act(async () => {
      eis.dispatchEvent(new CustomEvent('change', { detail: { checked: true } }));
    });
    await klik(knoppen('Afronden met 1 open')[0]);
    expect(updateIssue).toHaveBeenCalledWith(expect.objectContaining({ casus_id: 'c1' }), 'is1', { status: IssueStatus.DONE, dod_checked: ['Demo gegeven'], antwoord: null });
    // Het paneel blijft open; alleen de checklist gaat dicht.
    expect(onClose).not.toHaveBeenCalled();
  });

  it('verwijderen vraagt eerst om bevestiging en sluit dan het paneel', async () => {
    const onClose = renderPaneel();
    await klik(document.querySelector('nldd-menu-item[text="Verwijderen"]')!);
    expect(deleteIssue).not.toHaveBeenCalled();
    expect(document.querySelector('nldd-modal-dialog')!.getAttribute('supporting-text')).toContain(
      'De taken eronder blijven staan',
    );
    const bevestig = knoppen('Verwijder vraag')[0];
    await klik(bevestig);
    expect(deleteIssue).toHaveBeenCalledWith(expect.objectContaining({ casus_id: 'c1' }), 'is1');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
