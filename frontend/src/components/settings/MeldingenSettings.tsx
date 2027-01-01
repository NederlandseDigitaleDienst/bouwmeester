import { InstellingenBlok } from '@/components/common/InstellingenBlok';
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
    <InstellingenBlok icon="bell" titel="Meldingen" samenvatting={enabled ? 'aan op dit apparaat' : 'uit op dit apparaat'} uitleg="Krijg een melding van je browser als er iets nieuws in je Inbox komt. Dit geldt voor dit apparaat.">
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
    </InstellingenBlok>
  );
}
