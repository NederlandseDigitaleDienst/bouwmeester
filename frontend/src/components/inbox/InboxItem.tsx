import { useRef } from 'react';
import { useNlddEvent } from '@/components/nldd/events';
import { useOpenNotificationTarget } from '@/hooks/useOpenNotificationTarget';
import { formatDateTimeShort } from '@/utils/dates';
import { richTextToPlain } from '@/utils/richtext';
import { cellText, PHONE_MAX, shorten } from './cellText';
import type { InboxItem as InboxItemType } from '@/types';

export interface InboxItemAction {
  icon: string;
  label: string;
  onClick: (item: InboxItemType) => void;
}

interface InboxItemProps {
  item: InboxItemType;
  onOpenThread?: (id: string) => void;
  onMarkRead?: (id: string) => void;
  /** There is nothing to open, so show the whole text. */
  onShowText?: (item: InboxItemType) => void;
  /** What can be done without opening it, at the end of the row. */
  action?: InboxItemAction;
}

/**
 * One icon per notification type. The icon carries the type, so the row needs
 * no separate type badge: a coloured tag under every title repeated what the
 * title already said and made each row a line taller.
 */
const NOTIFICATION_ICONS: Record<string, string> = {
  task_assigned: 'check-list',
  task_reassigned: 'check-list',
  task_completed: 'check-mark-circle',
  task_overdue: 'clock',
  node_updated: 'file-text-pencil',
  edge_created: 'link',
  stakeholder_added: 'person-2',
  stakeholder_role_changed: 'person-2',
  coverage_needed: 'person-badge-plus',
  politieke_input_imported: 'megaphone',
  mention: 'at',
  direct_message: 'message-rectangle-text',
  agent_prompt: 'sparkles',
  opdracht_created: 'clipboard',
  opdracht_status_changed: 'clipboard',
  access_request: 'key',
  placement_request: 'person-badge-plus',
  placement_approved: 'check-mark-circle',
  placement_denied: 'dismiss-circle',
  people_left: 'person-2',
  sync_alert: 'refresh',
  lead_assigned: 'lightbulb',
  lead_stage_changed: 'lightbulb',
  lead_contact_added: 'lightbulb',
  lead_activity_added: 'lightbulb',
  task_comment_added: 'message-rectangle-text',
  organisatie_voorstellen: 'person-badge-plus',
  emoji_reaction: 'face-smiling',
};

/**
 * Types whose message only restates the title. A mention says "Je bent genoemd
 * in: X" as title and "Je bent vermeld in 'X'." as message; showing both gives
 * two lines of the same fact. For those the second line names the sender.
 */
const MESSAGE_REPEATS_TITLE = new Set(['mention']);

function supportingText(item: InboxItemType, max?: number): string {
  const parts: string[] = item.note ? [item.note] : [];
  if (item.notification_type && MESSAGE_REPEATS_TITLE.has(item.notification_type)) {
    if (item.sender_name) parts.push(`Door ${item.sender_name}`);
  } else {
    const plain = cellText(shorten(richTextToPlain(item.description), max));
    if (plain) parts.push(plain);
  }
  if (item.reply_count) {
    parts.push(`${item.reply_count} ${item.reply_count === 1 ? 'reactie' : 'reacties'}`);
  }
  return parts.join(' · ');
}

export function InboxItemCard({ item, onOpenThread, onMarkRead, onShowText, action }: InboxItemProps) {
  const openTarget = useOpenNotificationTarget();
  const openRef = useRef<HTMLElement>(null);
  const actionRef = useRef<HTMLElement>(null);

  const handleClick = () => {
    if (!item.read && onMarkRead) {
      onMarkRead(item.id);
    }
    if (item.type === 'message' && onOpenThread) {
      onOpenThread(item.id);
    } else {
      const opened = openTarget({
        type: item.notification_type,
        title: item.title,
        taskId: item.task_id,
        nodeId: item.node_id,
        leadId: item.lead_id,
      });
      if (!opened) onShowText?.(item);
    }
  };

  useNlddEvent(openRef, 'click', handleClick);
  useNlddEvent(actionRef, 'click', action ? () => action.onClick(item) : undefined);

  const icon = (item.notification_type && NOTIFICATION_ICONS[item.notification_type]) || 'bell';
  const title = cellText(item.title);
  const supporting = supportingText(item);
  const phoneSupporting = supportingText(item, PHONE_MAX);

  const date = formatDateTimeShort(item.created_at);

  // On a phone the date sits above the title, because beside it the title is
  // left with half the row and breaks over three lines.
  return (
    <nldd-list-item size="sm">
      <nldd-list-item-segment ref={openRef} button width="full">
        <nldd-icon-cell
          icon={icon}
          size="20"
          vertical-alignment="top"
          color={item.read ? 'secondary' : 'accent'}
        />
        <nldd-spacer-cell size="12" />
        <nldd-text-cell
          hide-above="sm"
          overline={date}
          text={title}
          {...(phoneSupporting ? { 'supporting-text': phoneSupporting } : {})}
          vertical-alignment="top"
        />
        <nldd-text-cell
          hide-below="md"
          text={title}
          {...(supporting ? { 'supporting-text': supporting } : {})}
          vertical-alignment="top"
        />
        <nldd-spacer-cell size="12" hide-below="md" />
        <nldd-text-cell
          hide-below="md"
          width="fit-content"
          min-width="max-content"
          supporting-text={date}
          vertical-alignment="top"
        />
      </nldd-list-item-segment>
      {action && !item.fixed && (
        <nldd-list-item-segment ref={actionRef} button accessible-label={`${action.label}: ${item.title}`}>
          <nldd-icon-cell icon={action.icon} size="20" color="secondary" />
        </nldd-list-item-segment>
      )}
    </nldd-list-item>
  );
}
