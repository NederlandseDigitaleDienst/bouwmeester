import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render as renderPlain } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { LeadListView } from './LeadListView';

const render = (ui: ReactElement) => renderPlain(ui, { wrapper: MemoryRouter });
const openLeadDetail = vi.fn();
const deleteLead = vi.fn();
const updateLead = vi.fn().mockResolvedValue({});
const moveLead = vi.fn().mockResolvedValue({});
const lead = (id: string, title: string, stage: string) => ({
  id, title, stage, sort_order: 0, description: null, tags: [], organization: 'COA',
  assignee: null, contact_names: [], attachment_count: 0, next_action_date: null, created_at: new Date().toISOString(),
});
// The server's order: Tweede first, although its phase comes later.
const leads = [lead('2', 'Tweede', 'verkennen'), lead('1', 'Eerste', 'inbox')];
let columns = [
  { slug: 'inbox', name: 'Inbox', color: 'neutral', sort_order: 0 },
  { slug: 'verkennen', name: 'Verkennen', color: 'neutral', sort_order: 1 },
];

vi.mock('@/hooks/useLeads', () => ({
  useLeads: () => ({ data: leads, isLoading: false }),
  useMergeLeads: () => ({ mutateAsync: vi.fn() }),
  useUpdateLead: () => ({ mutate: updateLead, mutateAsync: updateLead }),
  useMoveLead: () => ({ mutateAsync: moveLead }),
  useLeadMetrics: () => ({ data: undefined }),
  useDeleteLead: () => ({ mutateAsync: deleteLead }),
}));
vi.mock('@/hooks/usePrepare', () => ({ usePrepareLead: () => () => {} }));
vi.mock('@/hooks/useLeadColumns', () => ({ useLeadColumns: () => ({ columns }) }));
vi.mock('@/hooks/usePeople', () => ({ usePeople: () => ({ data: [] }) }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPerson: { id: 'ik', naam: 'Ik' } }) }));
vi.mock('@/contexts/LeadDetailContext', () => ({ useLeadDetail: () => ({ openLeadDetail }) }));

const fire = (el: Element | null | undefined, type: string) =>
  act(async () => {
    expect(el).toBeTruthy();
    el!.dispatchEvent(new CustomEvent(type));
  });
const titles = () => [...document.querySelectorAll('nldd-list-item nldd-text-cell[hyphens]')].map((c) => c.getAttribute('text'));
const byText = (tag: string, text: string) => document.querySelector(`${tag}[text="${text}"]`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) => ({ matches: query === '(max-width: 640px)', media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
  );
});
afterEach(() => vi.restoreAllMocks());

describe('LeadListView op de telefoon', () => {
  it('zet elke fase onder zijn eigen kop, met wat net binnen is bovenaan', () => {
    render(<LeadListView initiatiefId="i" />);
    expect([...document.querySelectorAll('nldd-title')].map((t) => t.getAttribute('text'))).toEqual(['Inbox (1)', 'Verkennen (1)']);
  });

  it('sorteert op fase, en volgt anders de volgorde van de server', async () => {
    const { rerender } = render(<LeadListView initiatiefId="i" />);
    expect(titles()).toEqual(['Eerste', 'Tweede']);
    rerender(<LeadListView initiatiefId="i" sortBy="created_at" />);
    expect(titles()).toEqual(['Tweede', 'Eerste']);
    rerender(<LeadListView initiatiefId="i" sortBy="title" />);
    expect(titles()).toEqual(['Eerste', 'Tweede']);
  });

  it('opent een lead met een tik, en vinkt hem aan tijdens het selecteren', async () => {
    render(<LeadListView initiatiefId="i" />);
    await fire(document.querySelector('nldd-list-item-segment[width="full"]'), 'click');
    expect(openLeadDetail).toHaveBeenCalledWith('1');

    await fire(byText('nldd-button', 'Selecteren'), 'click');
    const rows = () => document.querySelectorAll('nldd-list-item[checkbox]');
    await fire(rows()[0], 'change');
    expect(byText('nldd-toolbar-title', '1 geselecteerd')).not.toBeNull();
    expect(byText('nldd-button', 'Samenvoegen')).toBeNull();
    await fire(rows()[1], 'change');
    expect(byText('nldd-button', 'Samenvoegen')).not.toBeNull();

    await fire(byText('nldd-button', 'Klaar'), 'click');
    expect(rows()).toHaveLength(0);
    expect(openLeadDetail).toHaveBeenCalledTimes(1);
  });

  it('verwijdert alleen wat je ziet, en laat aangevinkt wat niet weg kon', async () => {
    deleteLead.mockImplementation((id: string) => (id === '2' ? Promise.reject(new Error('casus')) : Promise.resolve()));
    const { rerender } = render(<LeadListView initiatiefId="i" />);
    await fire(byText('nldd-button', 'Selecteren'), 'click');
    const rows = () => document.querySelectorAll('nldd-list-item[checkbox]');
    await fire(rows()[0], 'change');
    await fire(rows()[1], 'change');

    // Een zoekopdracht haalt er een uit beeld: die telt niet meer mee.
    rerender(<LeadListView initiatiefId="i" searchQuery="Tweede" />);
    expect(byText('nldd-toolbar-title', '1 geselecteerd')).not.toBeNull();
    rerender(<LeadListView initiatiefId="i" />);

    await fire(byText('nldd-button', 'Verwijderen'), 'click');
    await fire(document.querySelector('nldd-modal-dialog nldd-button[text="Verwijder leads"]'), 'click');
    expect(deleteLead.mock.calls.map(([id]) => id)).toEqual(['2', '1']);
    expect(byText('nldd-toolbar-title', '1 geselecteerd')).not.toBeNull();
  });
  it('pakt op en is dan klaar met selecteren', async () => {
    render(<LeadListView initiatiefId="i" />);
    await fire(byText('nldd-button', 'Selecteren'), 'click');
    await fire(document.querySelectorAll('nldd-list-item[checkbox]')[0], 'change');
    await fire(byText('nldd-button', 'Oppakken'), 'click');
    expect(updateLead).toHaveBeenCalledTimes(1);
    expect(updateLead).toHaveBeenCalledWith({ id: '1', data: { assignee_id: 'ik', stage: 'verkennen' } });
    expect(document.querySelector('nldd-list-item[checkbox]')).toBeNull();
  });

  it('pakt op naar de eerste eigen kolom als Verkennen er niet is', async () => {
    const eerder = columns;
    columns = [
      { slug: 'koelkast', name: 'Koelkast', color: 'neutral', sort_order: 1 },
      { slug: 'inbox', name: 'Inbox', color: 'neutral', sort_order: 0 },
      { slug: 'kennismaken', name: 'Kennismaken', color: 'neutral', sort_order: 2 },
    ];
    render(<LeadListView initiatiefId="i" />);
    // Een lead in een fase die er niet meer is, valt niet weg.
    expect(titles()).toEqual(['Eerste', 'Tweede']);
    await fire(byText('nldd-button', 'Selecteren'), 'click');
    await fire(document.querySelectorAll('nldd-list-item[checkbox]')[0], 'change');
    await fire(byText('nldd-button', 'Oppakken'), 'click');
    expect(updateLead).toHaveBeenCalledWith({ id: '1', data: { assignee_id: 'ik', stage: 'kennismaken' } });
    columns = eerder;
  });

  it('biedt Oppakken en Koelkast alleen aan voor wat net binnen is', async () => {
    render(<LeadListView initiatiefId="i" />);
    await fire(byText('nldd-button', 'Selecteren'), 'click');
    await fire(document.querySelectorAll('nldd-list-item[checkbox]')[0], 'change');
    expect(byText('nldd-button', 'Koelkast')).not.toBeNull();
    await fire(document.querySelectorAll('nldd-list-item[checkbox]')[1], 'change');
    expect(byText('nldd-button', 'Oppakken')).toBeNull();
    expect(byText('nldd-button', 'Koelkast')).toBeNull();
  });

  it('zegt bij een zoekopdracht zonder resultaat dat er niets gevonden is', () => {
    const { container } = render(<LeadListView initiatiefId="i" searchQuery="xyz" />);
    expect(container.innerHTML).toContain('Geen leads gevonden');
  });
});
