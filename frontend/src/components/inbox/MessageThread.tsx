import { Fragment, useEffect, useId, useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { RichTextEditor } from '@/components/common/RichTextEditor';
import { Modal } from '@/components/common/Modal';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { useNotification, useReplies, useReplyToNotification, useMarkNotificationRead, useReactToMessage } from '@/hooks/useNotifications';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { EmojiPopover } from './EmojiPopover';
import type { Notification } from '@/types';

/** The limit of the backend, `ReplyRequest` in `schema/notification.py`. */
const MAX_LENGTH = 10_000;

interface MessageThreadProps {
  notificationId: string;
  onClose: () => void;
}

interface ThreadMessageProps {
  message: Notification;
  isCurrentUser: boolean;
  emojiPopoverId: string;
  /** The react button was pressed: the shared popover opens at this message. */
  onOpenEmoji: () => void;
  onReact: (emoji: string) => void;
}

function ThreadMessage({ message, isCurrentUser, emojiPopoverId, onOpenEmoji, onReact }: ThreadMessageProps) {
  const ref = useRef<HTMLElement>(null);

  useNlddEvent(ref, 'action', (event) => {
    const { action, reaction } = (event as CustomEvent<{ action: string; reaction?: string }>).detail;
    if (action !== 'react') return;
    if (!reaction) {
      onOpenEmoji();
      return;
    }
    // The message would count the reaction itself, and keep it when the backend
    // refuses. It shows what the backend has, which the refetch brings.
    event.preventDefault();
    onReact(reaction);
  });

  // A new array makes the message render again, so only on new reactions.
  const reactions = useMemo(
    () =>
      message.reactions.map((r) => ({
        emoji: r.emoji,
        count: r.count,
        mine: r.reacted_by_me,
        names: r.sender_names,
      })),
    [message.reactions],
  );

  return (
    <nldd-message
      ref={ref}
      id={`bericht-${message.id}`}
      author={isCurrentUser ? 'Jij' : message.sender_name}
      datetime={message.created_at}
      outgoing={orUndef(isCurrentUser)}
      actions="react"
      reaction-popover={emojiPopoverId}
      reactions={reactions}
    >
      <RichTextDisplay content={message.message} fallback="" inMessage />
    </nldd-message>
  );
}

/** The day a message was sent, in the time zone of the reader. */
function dayOf(message: Notification): string {
  return format(new Date(message.created_at), 'yyyy-MM-dd');
}

export function MessageThread({ notificationId, onClose }: MessageThreadProps) {
  const [replyText, setReplyText] = useState('');
  const composerRef = useRef<HTMLElement>(null);
  const emojiPopoverRef = useRef<HTMLElement>(null);
  const emojiPopoverId = useId();
  const emojiMessageId = useRef<string | null>(null);
  const { currentPerson } = useCurrentPerson();
  const { data: parentMessage } = useNotification(notificationId);
  const { data: replies, isPending: repliesPending } = useReplies(notificationId);
  const replyMutation = useReplyToNotification();
  const markRead = useMarkNotificationRead();
  const reactMutation = useReactToMessage();

  const handleReact = (messageId: string, emoji: string) => {
    if (!currentPerson) return;
    reactMutation.mutate({
      notificationId: messageId,
      data: { sender_id: currentPerson.id, emoji },
    });
  };

  // Mark as read when opened — only if current user is the recipient (person_id),
  // not the sender.  After a reply the backend marks the root unread for the
  // recipient; we must not immediately re-mark it read for the sender.
  useEffect(() => {
    if (
      parentMessage &&
      !parentMessage.is_read &&
      currentPerson?.id === parentMessage.person_id
    ) {
      markRead.mutate(parentMessage.id);
    }
  }, [parentMessage?.id, parentMessage?.is_read]); // eslint-disable-line react-hooks/exhaustive-deps

  useNlddEvent(composerRef, 'send', (event) => {
    // The composer empties the field on `send`. Canceled, the text stays until
    // the backend has it, so a failed message is not lost.
    event.preventDefault();
    const text = (event as CustomEvent<{ value: string }>).detail.value.trim();
    if (!currentPerson || !text || replyMutation.isPending) return;
    replyMutation.mutate(
      { notificationId, data: { sender_id: currentPerson.id, message: text } },
      // Not what was typed while it was on its way.
      { onSuccess: () => setReplyText((current) => (current.trim() === text ? '' : current)) },
    );
  });

  if (!parentMessage) return null;

  // All at once: replies that come in after the first message would count as
  // new messages, and the list would not open at the latest one.
  const messages = repliesPending ? [] : [parentMessage, ...(replies ?? [])];

  return (
    <Modal
      open
      fill
      onClose={onClose}
      title={parentMessage.title}
      size="lg"
      entityLabel={
        replies ? `${replies.length} ${replies.length === 1 ? 'reactie' : 'reacties'}` : 'Laden...'
      }
    >
      <nldd-messenger>
        <nldd-message-list accessible-label={parentMessage.title}>
          {messages.map((message, index) => {
            const day = dayOf(message);
            return (
              <Fragment key={message.id}>
                {(index === 0 || day !== dayOf(messages[index - 1])) && (
                  <nldd-message-list-marker datetime={day} heading-level={2} />
                )}
                <ThreadMessage
                  message={message}
                  isCurrentUser={message.sender_id === currentPerson?.id}
                  emojiPopoverId={emojiPopoverId}
                  onOpenEmoji={() => {
                    emojiMessageId.current = message.id;
                  }}
                  onReact={(emoji) => handleReact(message.id, emoji)}
                />
              </Fragment>
            );
          })}
        </nldd-message-list>
        <nldd-message-composer
          ref={composerRef}
          slot="footer"
          accessible-label="Typ een reactie"
          placeholder="Typ een reactie..."
          maxlength={MAX_LENGTH}
          disabled={orUndef(!currentPerson)}
        >
          <RichTextEditor value={replyText} onChange={setReplyText} bare />
        </nldd-message-composer>
      </nldd-messenger>
      <EmojiPopover
        id={emojiPopoverId}
        ref={emojiPopoverRef}
        onSelect={(emoji) => {
          if (emojiMessageId.current) handleReact(emojiMessageId.current, emoji);
        }}
      />
    </Modal>
  );
}
