import { useState } from 'react';
import { useToast } from '@/contexts/ToastContext';
import {
  isBrowserNotificationsEnabled,
  isNotificationSoundEnabled,
  requestNotificationPermission,
  setBrowserNotificationsEnabled,
  setNotificationSoundEnabled,
} from '@/hooks/useBrowserNotifications';
import { Schakelaar } from './Schakelaar';

/** Whether the browser says something when a notification comes in, and with a sound. Kept per device. */
export function MeldingenSettings() {
  const [enabled, setEnabled] = useState(isBrowserNotificationsEnabled);
  const [sound, setSound] = useState(isNotificationSoundEnabled);
  const { showError } = useToast();

  if (!('Notification' in window)) return null;

  const turn = (on: boolean) => {
    setBrowserNotificationsEnabled(on);
    setEnabled(on);
  };
  const toggle = async () => {
    if (enabled) return turn(false);
    const permission = await requestNotificationPermission();
    if (permission === 'granted') turn(true);
    else if (permission === 'denied') {
      showError('Browsermeldingen zijn geblokkeerd. Sta meldingen toe in je browserinstellingen.');
    }
  };

  return (
    <nldd-card>
      <nldd-container padding="24" sm-padding="16" gap="16">
        <nldd-container gap="2">
          <nldd-title size="display-5"><h2>Meldingen</h2></nldd-title>
          <nldd-text size="sm" color="secondary">
            <p>Krijg een melding van je browser als er iets nieuws in je Inbox komt. Dit geldt voor dit apparaat.</p>
          </nldd-text>
        </nldd-container>
        <nldd-container gap="8">
          <Schakelaar label="Browsermeldingen" aan={enabled} onWissel={() => void toggle()} />
          {enabled && (
            <Schakelaar
              label="Met geluid"
              aan={sound}
              onWissel={() => {
                setNotificationSoundEnabled(!sound);
                setSound(!sound);
              }}
            />
          )}
        </nldd-container>
      </nldd-container>
    </nldd-card>
  );
}
