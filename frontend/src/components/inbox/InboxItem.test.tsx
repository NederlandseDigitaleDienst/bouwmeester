import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import type { InboxItem } from '@/types';
import { InboxItemCard } from './InboxItem';

const { openTask, openNode, openLead } = vi.hoisted(() => ({
  openTask: vi.fn(),
  openNode: vi.fn(),
  openLead: vi.fn(),
}));

vi.mock('@/contexts/TaskDetailContext', () => ({ useTaskDetail: () => ({ openTaskDetail: openTask }) }));
vi.mock('@/contexts/NodeDetailContext', () => ({ useNodeDetail: () => ({ openNodeDetail: openNode }) }));
vi.mock('@/contexts/LeadDetailContext', () => ({ useLeadDetail: () => ({ openLeadDetail: openLead }) }));

function Address() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}

function clickRow(over: Partial<InboxItem>) {
  const onMarkRead = vi.fn();
  const onOpenThread = vi.fn();
  const onShowText = vi.fn();
  const item: InboxItem = {
    id: 'm1',
    type: 'notification',
    title: 'Melding',
    created_at: '2026-12-10T09:00:00Z',
    read: false,
    ...over,
  };
  const { container } = render(
    <MemoryRouter initialEntries={['/']}>
      <InboxItemCard item={item} onMarkRead={onMarkRead} onOpenThread={onOpenThread} onShowText={onShowText} />
      <Address />
    </MemoryRouter>,
  );
  fireEvent.click(container.querySelector('nldd-list-item-segment')!);
  return { address: container.querySelector('output')!.textContent, onMarkRead, onOpenThread, onShowText };
}

describe('InboxItemCard', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['access_request', '/admin?tab=requests'],
    ['placement_request', '/admin?tab=placements'],
    ['people_left', '/admin?tab=vertrokken'],
    ['organisatie_voorstellen', '/admin?tab=voorstellen'],
  ])('%s gaat naar %s en wordt gelezen', (notification_type, expected) => {
    const { address, onMarkRead } = clickRow({ notification_type });
    expect(address).toBe(expected);
    expect(onMarkRead).toHaveBeenCalledWith('m1');
  });

  it('een vermelding opent de taak, de node of de lead waar ze in staat', () => {
    clickRow({ notification_type: 'mention', task_id: 't1', node_id: 'n1' });
    expect(openTask).toHaveBeenCalledWith('t1');
    expect(openNode).not.toHaveBeenCalled();

    clickRow({ notification_type: 'mention', node_id: 'n2' });
    expect(openNode).toHaveBeenCalledWith('n2');

    clickRow({ notification_type: 'mention', lead_id: 'l1' });
    expect(openLead).toHaveBeenCalledWith('l1');
  });

  it.each([
    ['6 mensen zijn waarschijnlijk vertrokken', '/admin?tab=vertrokken'],
    ['2 organisaties staan er waarschijnlijk dubbel in', '/admin?tab=reconciliation'],
    ['Ophalen lukt al een dag niet: bedragen uit FCC', '/admin?tab=system'],
    ['Ophalen mislukt: Overheidsorganisaties (TOOI)', '/admin?tab=sync-status'],
  ])('een melding van een bron, "%s", gaat naar %s', (title, expected) => {
    expect(clickRow({ notification_type: 'sync_alert', title }).address).toBe(expected);
  });

  // Every type of `NotificationType` in the backend, without anything linked to it.
  it.each([
    'task_assigned', 'task_overdue', 'task_completed', 'task_reassigned', 'node_updated', 'edge_created',
    'coverage_needed', 'stakeholder_added', 'stakeholder_role_changed', 'politieke_input_imported', 'mention',
    'access_request', 'placement_request', 'placement_approved', 'placement_denied', 'opdracht_created',
    'opdracht_status_changed', 'lead_assigned', 'lead_stage_changed', 'lead_contact_added', 'lead_activity_added',
    'task_comment_added', 'sync_alert', 'people_left', 'leidinggevende_klopt_niet', 'organisatie_voorstellen', 'iets_nieuws',
  ])('tikken op %s doet altijd iets', (notification_type) => {
    const { address, onShowText } = clickRow({ notification_type });
    expect(address !== '/' || onShowText.mock.calls.length === 1).toBe(true);
  });

  it('een bericht opent het gesprek', () => {
    const { address, onOpenThread } = clickRow({ type: 'message', notification_type: 'direct_message' });
    expect(onOpenThread).toHaveBeenCalledWith('m1');
    expect(address).toBe('/');
  });
});
