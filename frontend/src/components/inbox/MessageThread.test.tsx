import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Notification } from '@/types';
import { MessageThread } from './MessageThread';

const { reply, react, markRead, thread } = vi.hoisted(() => ({
  reply: vi.fn(),
  react: vi.fn(),
  markRead: vi.fn(),
  thread: { parent: undefined as unknown, replies: undefined as unknown },
}));

vi.mock('@/contexts/CurrentPersonContext', () => ({
  useCurrentPerson: () => ({ currentPerson: { id: 'sanne' } }),
}));
vi.mock('@/contexts/TaskDetailContext', () => ({ useTaskDetail: () => ({ openTaskDetail: vi.fn() }) }));
vi.mock('@/contexts/NodeDetailContext', () => ({ useNodeDetail: () => ({ openNodeDetail: vi.fn() }) }));
vi.mock('@/hooks/useNotifications', () => ({
  useNotification: () => ({ data: thread.parent }),
  useReplies: () => ({ data: thread.replies, isPending: thread.replies === undefined }),
  useReplyToNotification: () => ({ mutate: reply, isPending: false }),
  useMarkNotificationRead: () => ({ mutate: markRead }),
  useReactToMessage: () => ({ mutate: react }),
}));

function bericht(over: Partial<Notification>): Notification {
  return {
    id: 'm1',
    person_id: 'sanne',
    sender_id: 'bram',
    sender_name: 'Bram Jansen',
    type: 'direct_message',
    title: 'Bericht van Bram Jansen',
    message: 'Hoi',
    is_read: true,
    reply_count: 0,
    created_at: '2026-12-10T09:00:00Z',
    reactions: [],
    ...over,
  };
}

function open() {
  const { container } = render(
    <MemoryRouter>
      <MessageThread notificationId="m1" onClose={vi.fn()} />
    </MemoryRouter>,
  );
  return container;
}

/** Dispatches an event of the design system; says whether the app canceled it. */
function dispatch(el: Element, type: string, detail: object): boolean {
  const event = new CustomEvent(type, { detail, bubbles: true, cancelable: true });
  act(() => {
    el.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

describe('MessageThread', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    thread.parent = bericht({});
    thread.replies = [
      bericht({ id: 'm2', sender_id: 'sanne', sender_name: 'Sanne Visser', message: '**Ja** hoor' }),
      bericht({ id: 'm3', created_at: '2026-12-12T09:00:00Z' }),
    ];
  });

  it('zet eigen berichten rechts, met de tekst direct in het bericht', () => {
    const messages = [...open().querySelectorAll('nldd-message')];
    expect(messages.map((m) => m.hasAttribute('outgoing'))).toEqual([false, true, false]);
    // Anders past het bericht zijn ballon niet aan de tekst aan.
    expect(messages.map((m) => m.firstElementChild?.localName)).toEqual(Array(3).fill('nldd-rich-text'));
    expect(screen.getByText('Ja').localName).toBe('strong');
  });

  it('zet een markering boven elke nieuwe dag', () => {
    const list = open().querySelector('nldd-message-list')!;
    expect([...list.children].map((el) => el.localName)).toEqual([
      'nldd-message-list-marker',
      'nldd-message',
      'nldd-message',
      'nldd-message-list-marker',
      'nldd-message',
    ]);
  });

  it('toont niets zolang de reacties laden, zodat de lijst bij het laatste bericht opent', () => {
    thread.replies = undefined;
    expect(open().querySelector('nldd-message')).toBeNull();
  });

  it('markeert als gelezen voor de ontvanger, niet voor de afzender', () => {
    thread.parent = bericht({ is_read: false });
    open();
    expect(markRead).toHaveBeenCalledWith('m1');
    markRead.mockClear();
    thread.parent = bericht({ is_read: false, person_id: 'bram', sender_id: 'sanne' });
    open();
    expect(markRead).not.toHaveBeenCalled();
  });

  it('houdt de tekst tot de backend het bericht heeft', () => {
    const container = open();
    const editor = container.querySelector('nldd-rich-text-editor')! as HTMLElement & { value?: string };
    dispatch(editor, 'input', { value: 'Prima ' });
    expect(dispatch(container.querySelector('nldd-message-composer')!, 'send', { value: 'Prima ' })).toBe(true);
    const [body, { onSuccess }] = reply.mock.calls[0];
    expect(body).toEqual({ notificationId: 'm1', data: { sender_id: 'sanne', message: 'Prima' } });
    expect(editor.value).toBe('Prima ');
    act(() => onSuccess());
    expect(editor.value).toBe('');
  });

  it('laat een reactie aan de backend, ook uit de gedeelde emoji-popover', () => {
    const container = open();
    const [first, , last] = container.querySelectorAll('nldd-message');
    expect(dispatch(first, 'action', { action: 'react', reaction: '👍', selected: true })).toBe(true);
    expect(react).toHaveBeenLastCalledWith({ notificationId: 'm1', data: { sender_id: 'sanne', emoji: '👍' } });

    // De knop van het laatste bericht opent de popover: de keuze is voor dat bericht.
    expect(last.getAttribute('reaction-popover')).toBe(container.querySelector('nldd-popover')!.id);
    dispatch(last, 'action', { action: 'react' });
    expect(react).toHaveBeenCalledTimes(1);
    // De eerste van de twaalf: 👍.
    fireEvent.click(container.querySelector('nldd-popover nldd-button')!);
    expect(react).toHaveBeenLastCalledWith({ notificationId: 'm3', data: { sender_id: 'sanne', emoji: '👍' } });
  });
});
