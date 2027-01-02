import { useEffect } from 'react';

import { apiPost } from '@/api/client';
import type { OnboardingFeature } from '@/contexts/AuthContext';
import { isAppOnPhone } from '@/utils/installApp';

/** The steps that still ask something. Nobody installs an app from within that app. */
export function openSteps(features: OnboardingFeature[]): OnboardingFeature[] {
  return features.filter((f) => f.blocking !== false && !(f.key === 'app' && isAppOnPhone()));
}

/**
 * Tells the server that the installed app was opened on a phone, once a day. An
 * app stays open for days, so coming back to it counts as well. Only the day is
 * sent along, by being today: nothing about the device.
 */
export function useAppGeopend(authenticated: boolean): void {
  useEffect(() => {
    if (!authenticated) return;
    let told = '';
    const tell = () => {
      const today = new Date().toDateString();
      if (document.visibilityState !== 'visible' || told === today || !isAppOnPhone()) return;
      told = today;
      apiPost('/api/auth/app-geopend', {}).catch(() => {
        // Nobody is waiting for this; the next time the app comes forward will do.
        told = '';
      });
    };
    tell();
    document.addEventListener('visibilitychange', tell);
    return () => document.removeEventListener('visibilitychange', tell);
  }, [authenticated]);
}
