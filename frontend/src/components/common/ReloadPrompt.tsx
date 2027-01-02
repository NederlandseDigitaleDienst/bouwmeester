import { useEffect } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { watchVersion } from '@/utils/appUpdate';

/** Registers the service worker, and keeps the tab on the version that is live. */
export function ReloadPrompt() {
  useRegisterSW({
    // Without this it loads the page again the moment the new worker is ready,
    // also while someone is typing. `watchVersion` picks the moment.
    onNeedReload: () => undefined,
  });
  useEffect(() => (import.meta.env.PROD ? watchVersion() : undefined), []);
  return null;
}
