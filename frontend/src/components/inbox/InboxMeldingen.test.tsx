import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Notification } from '@/types';
import { InboxMeldingen } from './InboxMeldingen';

const state = vi.hoisted(() => ({
  fresh: [] as object[],
  earlier: [] as object[],
  parts: [] as object[],
  tasks: [] as object[],
  read: vi.fn(),
  readAll: vi.fn(),
  unread: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@/hooks/useNotifications', () => ({
  useNotifications: () => ({ data: state.fresh, isLoading: false }),
  useEarlierNotifications: () => ({ data: { pages: [state.earlier] }, isLoading: false }),
  useMarkNotificationRead: () => ({ mutate: state.read }),
  useMarkAllNotificationsRead: () => ({ mutate: state.readAll, isPending: false }),
  useMarkNotificationsUnread: () => ({ mutate: state.unread }),
}));
vi.mock('@/hooks/useTasks', () => ({ useTasksByPerson: () => ({ data: state.tasks }) }));
vi.mock('@/components/admin/useAdminParts', () => ({ useAdminParts: () => ({ parts: state.parts, counting: false }) }));
vi.mock('@/contexts/CurrentPersonContext', () => ({ useCurrentPerson: () => ({ currentPersonId: 'p1' }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showSuccess: state.toast }) }));
vi.mock('@/hooks/useOpenNotificationTarget', () => ({ useOpenNotificationTarget: () => () => false }));
vi.mock('./MessageThread', () => ({ MessageThread: () => null }));

const melding = (id: string, title: string, more: Partial<Notification> = {}) =>
  ({ id, title, type: 'mention', is_read: false, reply_count: 0, created_at: '2026-12-10T09:00:00Z', ...more }) as Notification;
const part = (id: string, waiting: string[]) => ({ id, label: id, icon: 'users', group: 'beoordelen', count: waiting.length, waiting, failed: false });
const show = (url = '/') => render(<MemoryRouter initialEntries={[url]}><InboxMeldingen /></MemoryRouter>).baseElement as HTMLElement;
const rows = (c: HTMLElement, label = 'Meldingen') =>
  [...c.querySelectorAll(`nldd-list[accessible-label="${label}"] nldd-list-item`)].map((row) => {
    const cell = row.querySelector('nldd-text-cell')!;
    return [cell.getAttribute('text'), cell.querySelector('[slot="supporting-text"]')?.textContent ?? null];
  });
const button = (c: HTMLElement, name: string) => c.querySelector(`[accessible-label="${name}"]`)!;

describe('InboxMeldingen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(state, { fresh: [], earlier: [], parts: [], tasks: [] });
  });

  it('houdt altijd een weg naar de eerdere', () => {
    const c = show();
    expect(rows(c)).toEqual([['Eerdere meldingen', null]]);
    expect(c.querySelector('nldd-title')?.getAttribute('supporting-text')).toBe('Er is niets nieuws');
    expect(c.querySelector('nldd-button')).toBeNull();
  });

  it('haalt er een weg zonder hem te openen, en dat is terug te draaien', () => {
    state.fresh = [melding('m1', 'Hallo'), melding('m2', 'Al gelezen', { is_read: true })];
    const c = show();
    expect(rows(c).map(([text]) => text)).toEqual(['Hallo', 'Eerdere meldingen']);
    act(() => void fireEvent.click(button(c, 'Haal weg: Hallo')));
    expect(state.read).toHaveBeenCalledWith('m1');
    expect(c.querySelector('nldd-sheet[open], nldd-window[open]')).toBeNull();
    state.toast.mock.calls[0][1].onAction();
    expect(state.unread).toHaveBeenCalledWith(['m1']);
  });

  it('alles gelezen is in één keer terug te draaien', () => {
    state.fresh = [melding('m1', 'Hallo')];
    const c = show();
    act(() => void fireEvent.click(c.querySelector('nldd-button[text="Alles gelezen"]')!));
    state.readAll.mock.calls[0][1].onSuccess({ ids: ['m1', 'm2'] });
    expect(state.toast.mock.calls[0][0]).toBe('2 meldingen weggehaald');
    state.toast.mock.calls[0][1].onAction();
    expect(state.unread).toHaveBeenCalledWith(['m1', 'm2']);
  });

  it('herhaalt niet wat nog bij Te doen staat, en zegt wat al afgehandeld is', () => {
    state.parts = [part('requests', ['Robin de Groot']), part('vertrokken', [])];
    state.tasks = [{ id: 't1', status: 'done' }];
    state.fresh = [
      melding('open', 'Nieuw toegangsverzoek: Robin de Groot', { type: 'access_request' }),
      melding('af', 'Nieuw toegangsverzoek: Kim Vos', { type: 'access_request' }),
      melding('weg', '6 mensen zijn waarschijnlijk vertrokken', { type: 'sync_alert' }),
      melding('taak', 'Nieuwe taak', { type: 'task_assigned', related_task_id: 't1' }),
      melding('onbekend', 'Teamverzoek: Sam Bos', { type: 'placement_request' }),
    ];
    expect(rows(show())).toEqual([
      ['Nieuw toegangsverzoek: Kim Vos', 'Al afgehandeld'],
      ['6 mensen zijn waarschijnlijk vertrokken', 'Al afgehandeld'],
      ['Nieuwe taak', 'Al afgehandeld'],
      // Without the right to see the requests nothing is said about them.
      ['Teamverzoek: Sam Bos', null],
      ['Eerdere meldingen', null],
    ]);
    // So the count in the menu does not point at something that is not here.
    expect(state.read.mock.calls).toEqual([['open']]);
  });

  it('zet een eerdere terug, behalve wat al bij Te doen staat', () => {
    state.parts = [part('requests', ['Robin de Groot'])];
    state.earlier = [
      melding('m1', 'Hallo', { is_read: true }),
      melding('m2', 'Nieuw toegangsverzoek: Robin de Groot', { type: 'access_request', is_read: true }),
    ];
    const c = show('/?toon=eerdere');
    expect(rows(c, 'Eerdere meldingen')[1]).toEqual(['Nieuw toegangsverzoek: Robin de Groot', 'Staat bij Te doen']);
    expect(c.querySelectorAll('[accessible-label^="Zet terug"]')).toHaveLength(1);
    act(() => void fireEvent.click(button(c, 'Zet terug: Hallo')));
    expect(state.unread).toHaveBeenCalledWith(['m1']);
  });
});
