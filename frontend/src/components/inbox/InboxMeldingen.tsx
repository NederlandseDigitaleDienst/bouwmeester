import { useEffect, useMemo, useRef, useState } from 'react';
import { useAdminParts } from '@/components/admin/useAdminParts';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { MeerTonen } from '@/components/common/MeerTonen';
import { EmptyState } from '@/components/common/EmptyState';
import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useToast } from '@/contexts/ToastContext';
import {
  useEarlierNotifications,
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useMarkNotificationsUnread,
  useNotifications,
} from '@/hooks/useNotifications';
import { useTasksByPerson } from '@/hooks/useTasks';
import { useUrlSheet } from '@/hooks/useUrlSheet';
import type { InboxItem, Notification } from '@/types';
import { isClosedTask } from '@/utils/taskStatus';
import { decisionState } from './decisions';
import { InboxList } from './InboxList';
import { MessageThread } from './MessageThread';

const MESSAGE_TYPES = new Set(['direct_message', 'agent_prompt']);
/** These ask for the task itself to be done. */
const TASK_ASKS = new Set(['task_assigned', 'task_reassigned', 'task_overdue']);

type State = 'open' | 'done' | null;

function itemOf(n: Notification, state: State): InboxItem {
  return {
    id: n.id,
    type: MESSAGE_TYPES.has(n.type) ? 'message' : 'notification',
    notification_type: n.type,
    title: n.title,
    description: n.last_message ?? n.message,
    node_id: n.related_node_id,
    task_id: n.related_task_id,
    lead_id: n.related_lead_id,
    sender_name: n.sender_name,
    reply_count: n.reply_count,
    // The list is in order of the latest reply, so that is the date to show.
    created_at: n.last_activity_at ?? n.created_at,
    read: n.is_read,
    note: state === 'done' ? 'Al afgehandeld' : undefined,
  };
}

/**
 * What is new, and nothing else: a notification that was opened, cleared or
 * read elsewhere is gone from here. None is ever lost, because the earlier
 * ones stay behind the last row, and each can be put back.
 *
 * Something that waits for a decision stands under Te doen as long as it does,
 * so it is not repeated here. Once it is decided, by whoever, the notification
 * says so.
 */
export function InboxMeldingen() {
  const { currentPersonId } = useCurrentPerson();
  const { showSuccess } = useToast();
  const sheet = useUrlSheet();
  const showEarlier = sheet.params.get('toon') === 'eerdere';

  const fresh = useNotifications(true);
  const earlier = useEarlierNotifications(showEarlier && !!currentPersonId);
  const { parts, counting } = useAdminParts();
  const { data: tasks } = useTasksByPerson(currentPersonId);
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();
  const markUnread = useMarkNotificationsUnread();
  const [threadId, setThreadId] = useState<string | null>(null);

  const closedTasks = useMemo(() => new Set((tasks ?? []).filter(isClosedTask).map((task) => task.id)), [tasks]);
  const stateOf = (n: Notification): State =>
    TASK_ASKS.has(n.type) && n.related_task_id && closedTasks.has(n.related_task_id) ? 'done' : decisionState(n, parts);

  const unread = (fresh.data ?? []).filter((n) => !n.is_read);
  const standsInTodo = counting ? [] : unread.filter((n) => stateOf(n) === 'open').map((n) => n.id);
  const items = unread.filter((n) => !standsInTodo.includes(n.id)).map((n) => itemOf(n, stateOf(n)));

  // Seen in Te doen, so it is not new any more: otherwise the menu keeps
  // counting something that is nowhere to be found among the notifications.
  const seen = useRef(new Set<string>());
  const toMark = standsInTodo.join(' ');
  const { mutate: read } = markRead;
  useEffect(() => {
    for (const id of toMark.split(' ').filter(Boolean)) {
      if (seen.current.has(id)) continue;
      seen.current.add(id);
      read(id);
    }
  }, [toMark, read]);

  const clear = (item: InboxItem) => {
    markRead.mutate(item.id);
    showSuccess('Melding weggehaald', { label: 'Ongedaan maken', onAction: () => markUnread.mutate([item.id]) });
  };
  const clearAll = () =>
    markAllRead.mutate(undefined, {
      onSuccess: ({ ids }) => {
        if (ids.length === 0) return;
        showSuccess(ids.length === 1 ? '1 melding weggehaald' : `${ids.length} meldingen weggehaald`, {
          label: 'Ongedaan maken',
          onAction: () => markUnread.mutate(ids),
        });
      },
    });

  const loading = fresh.isLoading || counting;
  const shown = markAllRead.isPending ? [] : items;
  const earlierRows = (earlier.data?.pages.flat() ?? []).filter((n) => n.is_read);

  return (
    <nldd-container gap="12">
      <nldd-title
        size="display-5"
        heading-level={2}
        text="Meldingen"
        {...(loading || fresh.isError ? {} : { 'supporting-text': shown.length > 0 ? 'Wat nieuw is' : 'Er is niets nieuws' })}
      >
        {shown.length > 0 && (
          <NlddButton slot="end" variant="neutral-tinted" size="sm" startIcon="check-mark" onClick={clearAll} text="Alles gelezen" />
        )}
      </nldd-title>

      {loading ? (
        <LoadingSpinner padding="32" />
      ) : fresh.isError && !fresh.data ? (
        <LoadError what="De meldingen" onRetry={() => void fresh.refetch()} />
      ) : (
        <InboxList
          items={shown}
          label="Meldingen"
          onOpenThread={setThreadId}
          onMarkRead={(id) => markRead.mutate(id)}
          action={{ icon: 'dismiss', label: 'Haal weg', onClick: clear }}
        >
          <NlddListItemButton onClick={() => sheet.push('toon', 'eerdere')} size="sm">
            <nldd-icon-cell icon="clock-arrow-counter-clockwise" size="20" color="secondary" />
            <nldd-spacer-cell size="12" />
            <nldd-text-cell text="Eerdere meldingen" />
            <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
          </NlddListItemButton>
        </InboxList>
      )}

      <Modal open={showEarlier} onClose={() => sheet.close('toon')} title="Eerdere meldingen" placement="right" size="lg" largeTitle>
        {earlier.isLoading || counting ? (
          <LoadingSpinner padding="32" />
        ) : earlier.isError && !earlier.data ? (
          <LoadError what="De eerdere meldingen" onRetry={() => void earlier.refetch()} />
        ) : earlierRows.length === 0 ? (
          <EmptyState icon="inbox" title="Nog geen eerdere meldingen" description="Wat je opent of weghaalt, vind je hier terug." />
        ) : (
          <nldd-container gap="12">
            <InboxList
              items={earlierRows.map((n) => {
                const state = stateOf(n);
                // It is in Te doen already, so there is nothing to put back.
                return { ...itemOf(n, state), ...(state === 'open' ? { note: 'Staat bij Te doen', fixed: true } : {}) };
              })}
              label="Eerdere meldingen"
              onOpenThread={setThreadId}
              action={{ icon: 'undo', label: 'Zet terug', onClick: (item) => markUnread.mutate([item.id]) }}
            />
            {earlier.hasNextPage && (
              <MeerTonen
                zichtbaar={earlierRows.length}
                wat="meldingen"
                loading={earlier.isFetchingNextPage}
                onMeer={() => void earlier.fetchNextPage()}
              />
            )}
          </nldd-container>
        )}
      </Modal>

      {threadId && <MessageThread notificationId={threadId} onClose={() => setThreadId(null)} />}
    </nldd-container>
  );
}
