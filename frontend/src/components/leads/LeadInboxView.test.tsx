import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { LeadInboxView } from './LeadInboxView';

const updateLead = vi.fn().mockResolvedValue({});
const openLeadDetail = vi.fn();
const lead = (id: string, title: string) => ({
  id, title, description: null, tags: [], contact_names: [], attachment_count: 0,
  organization: 'COA', created_at: new Date().toISOString(),
});

vi.mock('@/hooks/useLeads', () => ({
  useLeads: () => ({ data: [lead('1', 'Eerste'), lead('2', 'Tweede')], isLoading: false }),
  useUpdateLead: () => ({ mutate: updateLead, mutateAsync: updateLead }),
  useMoveLead: () => ({ mutateAsync: vi.fn() }),
}));
let columns = [{ slug: 'inbox', sort_order: 0 }, { slug: 'verkennen', sort_order: 1 }];
vi.mock('@/hooks/usePrepare', () => ({ usePrepareLead: () => () => {} }));
vi.mock('@/hooks/useLeadColumns', () => ({ useLeadColumns: () => ({ columns }) }));
vi.mock('@/hooks/usePeople', () => ({ usePeople: () => ({ data: [] }) }));
vi.mock('@/contexts/LeadDetailContext', () => ({ useLeadDetail: () => ({ openLeadDetail }) }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPerson: { id: 'ik', naam: 'Ik' } }) }));

const fire = (el: Element | null, type: string) =>
  act(async () => {
    expect(el).not.toBeNull();
    el!.dispatchEvent(new CustomEvent(type));
  });
const button = (text: string) => document.querySelector(`nldd-button[text="${text}"]`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) => ({ matches: query === '(max-width: 640px)', media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList,
  );
});
afterEach(() => vi.restoreAllMocks());

describe('LeadInboxView op de telefoon', () => {
  it('opent een lead met een tik op de rij, zonder vakjes', async () => {
    render(<LeadInboxView initiatiefId="i" />);
    expect(document.querySelector('nldd-checkbox')).toBeNull();
    await fire(document.querySelector('nldd-list-item-segment[width="full"]'), 'click');
    expect(openLeadDetail).toHaveBeenCalledWith('1');
  });

  it('selecteert met een tik na Selecteren, pakt op en is dan klaar met selecteren', async () => {
    render(<LeadInboxView initiatiefId="i" />);
    await fire(button('Selecteren'), 'click');
    await fire(document.querySelectorAll('nldd-list-item[checkbox]')[1], 'change');
    expect(document.querySelector('nldd-toolbar-title')).toHaveAttribute('text', '1 geselecteerd');
    await fire(button('Oppakken'), 'click');
    expect(updateLead).toHaveBeenCalledTimes(1);
    expect(updateLead).toHaveBeenCalledWith({ id: '2', data: { assignee_id: 'ik', stage: 'verkennen' } });
    expect(document.querySelector('nldd-list-item[checkbox]')).toBeNull();
  });

  it('pakt op naar de eerste eigen kolom als Verkennen er niet is', async () => {
    const eerder = columns;
    columns = [{ slug: 'koelkast', sort_order: 1 }, { slug: 'inbox', sort_order: 0 }, { slug: 'kennismaken', sort_order: 2 }];
    render(<LeadInboxView initiatiefId="i" />);
    await fire(button('Selecteren'), 'click');
    await fire(document.querySelectorAll('nldd-list-item[checkbox]')[0], 'change');
    await fire(button('Oppakken'), 'click');
    expect(updateLead).toHaveBeenCalledWith({ id: '1', data: { assignee_id: 'ik', stage: 'kennismaken' } });
    columns = eerder;
  });

  it('zegt bij een zoekopdracht zonder resultaat niet dat alles is opgepakt', () => {
    const { container } = render(<LeadInboxView initiatiefId="i" searchQuery="xyz" />);
    expect(container.innerHTML).toContain('Geen leads gevonden');
  });
});
