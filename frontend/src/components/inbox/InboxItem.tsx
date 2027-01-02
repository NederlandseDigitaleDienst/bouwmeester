import { LijstRij } from '@/components/common/LijstRij';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useOpenNotificationTarget } from '@/hooks/useOpenNotificationTarget';
import { formatReceived } from '@/utils/dates';
import { previewText } from '@/utils/richtext';
import { PHONE_MAX, shorten } from './cellText';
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
  leidinggevende_klopt_niet: 'person-2',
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

function factsOf(item: InboxItemType, max?: number): (string | undefined)[] {
  const repeats = !!item.notification_type && MESSAGE_REPEATS_TITLE.has(item.notification_type);
  return [
    item.note,
    repeats ? item.sender_name && `Door ${item.sender_name}` : shorten(previewText(item.description), max),
    item.reply_count ? `${item.reply_count} ${item.reply_count === 1 ? 'reactie' : 'reacties'}` : undefined,
  ];
}

export function InboxItemCard({ item, onOpenThread, onMarkRead, onShowText, action }: InboxItemProps) {
  const openTarget = useOpenNotificationTarget();
  const phone = useIsPhone();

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

  const icon = (item.notification_type && NOTIFICATION_ICONS[item.notification_type]) || 'bell';
  return (
    <LijstRij
      titel={item.title}
      vooraan={<nldd-icon-cell icon={icon} color={item.read ? 'secondary' : 'accent'} />}
      feiten={factsOf(item, phone ? PHONE_MAX : undefined)}
      datum={{ tekst: formatReceived(item.created_at) }}
      onOpen={handleClick}
      icoonKnop={action && !item.fixed ? { tekst: action.label, icon: action.icon, onClick: () => action.onClick(item) } : undefined}
    />
  );
}
