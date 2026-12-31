import { BrowserNotificationToggle, NotificationSoundToggle } from '@/components/common/NotificationBell';

/** On a phone: the two switches that are in the bell's popover on a wider screen. */
export function MeldingenSettings() {
  if (!('Notification' in window)) return null;
  return (
    <nldd-card>
      <nldd-container padding="16" gap="16">
        <nldd-container gap="2">
          <nldd-title size="display-5"><h2>Meldingen</h2></nldd-title>
          <nldd-text size="sm" color="secondary">
            <p>Krijg een melding van je browser als er iets nieuws in je Inbox komt.</p>
          </nldd-text>
        </nldd-container>
        <nldd-container layout="row" width="fit-content" gap="8">
          <BrowserNotificationToggle />
          <NotificationSoundToggle />
        </nldd-container>
      </nldd-container>
    </nldd-card>
  );
}
