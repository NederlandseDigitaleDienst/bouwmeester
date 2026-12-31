import { useState, useRef } from 'react';
import { useNotifications, useUnreadCount, useMarkNotificationRead, useMarkAllNotificationsRead } from '@/hooks/useNotifications';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useOpenNotificationTarget } from '@/hooks/useOpenNotificationTarget';
import { useNlddEvent, orUndef } from '@/components/nldd/events';
import { timeAgo } from '@/utils/dates';
import type { Notification } from '@/types';
import { richTextToPlain } from '@/utils/richtext';
import { cellText, PHONE_MAX, shorten } from '@/components/inbox/cellText';
import { MessageThread } from '@/components/inbox/MessageThread';
import { NOTIFICATION_TYPE_LABELS, titleCase } from '@/types';
import {
  useBrowserNotifications,
  isBrowserNotificationsEnabled,
  setBrowserNotificationsEnabled,
  isNotificationSoundEnabled,
  setNotificationSoundEnabled,
  requestNotificationPermission,
} from '@/hooks/useBrowserNotifications';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useToast } from '@/contexts/ToastContext';

function NotificationItem({
  notification,
  onMarkRead,
  onClick,
}: {
  notification: Notification;
  onMarkRead: (id: string) => void;
  onClick: () => void;
}) {
  const label =
    NOTIFICATION_TYPE_LABELS[notification.type] || titleCase(notification.type.replace(/_/g, ' '));
  const body = richTextToPlain(notification.last_message ?? notification.message ?? '');

  const title = cellText(notification.title);

  const openRef = useRef<HTMLElement>(null);
  const readRef = useRef<HTMLElement>(null);
  useNlddEvent(openRef, 'click', onClick);
  useNlddEvent(readRef, 'click', () => onMarkRead(notification.id));

  // Two things to do with an unread row, so two segments: opening it, and
  // marking it as read without opening.
  return (
    <nldd-list-item size="sm">
      <nldd-list-item-segment ref={openRef} button width="full">
        <nldd-text-cell
          overline={`${label.charAt(0).toUpperCase()}${label.slice(1)} · ${timeAgo(notification.last_activity_at ?? notification.created_at)}`}
          text={notification.is_read ? title : `**${title}**`}
          {...(notification.is_read ? { color: 'secondary' as const } : {})}
          {...(body ? { 'supporting-text': cellText(shorten(body, PHONE_MAX)) } : {})}
        />
        <nldd-spacer-cell size="8" />
      </nldd-list-item-segment>
      {!notification.is_read && (
        <nldd-list-item-segment
          ref={readRef}
          button
          accessible-label={`Markeer als gelezen: ${notification.title}`}
        >
          <nldd-icon-cell icon="check-mark" size="20" color="secondary" />
        </nldd-list-item-segment>
      )}
    </nldd-list-item>
  );
}

/** An nldd-icon-button that reports clicks through the element's own event. */
function NlddIconButton({
  onClick,
  ...props
}: React.ComponentProps<'nldd-icon-button'> & {
  onClick?: (event: MouseEvent) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', (e) => onClick?.(e as MouseEvent));
  return <nldd-icon-button ref={ref} {...props} />;
}

/** Same, for nldd-toggle-button. */
function NlddToggleButton({
  onClick,
  ...props
}: React.ComponentProps<'nldd-toggle-button'> & {
  onClick?: (event: MouseEvent) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', (e) => onClick?.(e as MouseEvent));
  return <nldd-toggle-button ref={ref} {...props} />;
}

export function BrowserNotificationToggle() {
  const [enabled, setEnabled] = useState(isBrowserNotificationsEnabled);
  const { showError } = useToast();

  if (!('Notification' in window)) return null;

  const handleToggle = async () => {
    if (enabled) {
      setBrowserNotificationsEnabled(false);
      setEnabled(false);
      return;
    }
    const permission = await requestNotificationPermission();
    if (permission === 'granted') {
      setBrowserNotificationsEnabled(true);
      setEnabled(true);
    } else if (permission === 'denied') {
      showError('Browsermeldingen zijn geblokkeerd. Sta meldingen toe in je browserinstellingen.');
    }
  };

  // A toggle button, not an icon button with two icons: there is no bell-slash
  // in the icon set, and the state belongs in aria-pressed anyway. The pressed
  // state is what says whether notifications are on, so it is announced rather
  // than left to whichever glyph is showing.
  return (
    <NlddToggleButton
      icon="bell"
      size="sm"
      selected={orUndef(enabled)}
      accessible-label={enabled ? 'Browsermeldingen uitschakelen' : 'Browsermeldingen inschakelen'}
      onClick={() => void handleToggle()}
    />
  );
}

export function NotificationSoundToggle() {
  const [soundOn, setSoundOn] = useState(isNotificationSoundEnabled);
  const notificationsOn = isBrowserNotificationsEnabled();

  if (!notificationsOn) return null;

  // This one does have a real pair of glyphs, so the icon changes as well as
  // the pressed state.
  return (
    <NlddToggleButton
      icon={soundOn ? 'speaker-volume-high' : 'speaker-slash'}
      size="sm"
      selected={orUndef(soundOn)}
      accessible-label={soundOn ? 'Geluid uitschakelen' : 'Geluid inschakelen'}
      onClick={() => {
        const next = !soundOn;
        setNotificationSoundEnabled(next);
        setSoundOn(next);
      }}
    />
  );
}

export function NotificationBell({ slot }: { slot?: string }) {
  const [threadId, setThreadId] = useState<string | null>(null);
  const popoverRef = useRef<HTMLElement>(null);
  const phone = useIsPhone();
  const openTarget = useOpenNotificationTarget();
  const { currentPersonId } = useCurrentPerson();

  useBrowserNotifications();

  const { data: countData } = useUnreadCount();
  const { data: notifications } = useNotifications(false);
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();

  const unreadCount = countData?.count ?? 0;

  if (!currentPersonId) return null;

  // The component's own hide(), not the native hidePopover(): it no-ops when the
  // popover is already closed instead of throwing.
  const close = () => (popoverRef.current as { hide?: () => void } | null)?.hide?.();

  // A message opens its thread here; everything else goes through the routing
  // shared with the inbox.
  const handleOpen = (notification: Notification) => {
    const type = notification.type;
    if (type === 'direct_message' || type === 'agent_prompt') {
      setThreadId(notification.id);
      close();
      return;
    }

    const opened = openTarget({
      type,
      taskId: notification.related_task_id,
      nodeId: notification.related_node_id,
      leadId: notification.related_lead_id,
    });
    if (!opened) return;

    if (!notification.is_read) markRead.mutate(notification.id);
    close();
  };

  const controls = (slot: 'toolbar' | 'end') => (
    <nldd-button-group slot={slot} size="sm" orientation="horizontal">
      <BrowserNotificationToggle />
      <NotificationSoundToggle />
      {unreadCount > 0 && (
        <NlddIconButton
          icon="checked"
          appearance="neutral-transparent"
          size="sm"
          accessible-label="Alles markeren als gelezen"
          onClick={() => markAllRead.mutate()}
        />
      )}
    </nldd-button-group>
  );

  return (
    <>
      {/* The popover sits in the button's `popup` slot, so the browser owns
          opening, toggling and light dismiss, and the button gets its
          aria-expanded and aria-haspopup wired up for free. The previous
          version did all of that by hand with a mousedown listener on
          document. On a narrow screen the popover becomes a bottom sheet by
          itself, which is what the fixed/absolute breakpoint dance replaced. */}
      <nldd-icon-button
        slot={slot}
        icon="bell"
        appearance="neutral-transparent"
        accessible-label={
          unreadCount > 0 ? `Meldingen (${unreadCount} ongelezen)` : 'Meldingen'
        }
        popup-type="dialog"
      >
        <nldd-popover
          slot="popup"
          ref={popoverRef}
          accessible-label="Meldingen"
          width="360px"
          placement="bottom-end"
          sm-full-height
        >
          <nldd-container gap="0">
            {/* The popover is a sheet on a phone and shows this bar only there:
                a way to close it within reach. */}
            <nldd-top-title-bar text="Meldingen" heading-level={2} dismiss-text="Sluiten">
              {phone && controls('toolbar')}
            </nldd-top-title-bar>
            {!phone && (
              <nldd-container padding="12">
                <nldd-title size="display-5" heading-level={2} text="Meldingen">
                  {controls('end')}
                </nldd-title>
              </nldd-container>
            )}

            {notifications && notifications.length > 0 ? (
              <nldd-container padding-inline="12">
                <nldd-list appearance="simple" accessible-label="Meldingen">
                  {notifications.map((notification) => (
                    <NotificationItem
                      key={notification.id}
                      notification={notification}
                      onMarkRead={(id) => markRead.mutate(id)}
                      onClick={() => handleOpen(notification)}
                    />
                  ))}
                </nldd-list>
              </nldd-container>
            ) : (
              <nldd-container padding="24" horizontal-alignment="center">
                <nldd-text size="sm" color="secondary">
                  <p>Geen meldingen</p>
                </nldd-text>
              </nldd-container>
            )}
          </nldd-container>
        </nldd-popover>
      </nldd-icon-button>

      {threadId && (
        <MessageThread notificationId={threadId} onClose={() => setThreadId(null)} />
      )}
    </>
  );
}
