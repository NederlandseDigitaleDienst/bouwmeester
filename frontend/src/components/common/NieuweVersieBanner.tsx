import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { NlddButton } from '@/components/nldd/NlddButton';
import { isOutdated, onOutdatedChange, reloadIfSafe, reloadNow } from '@/utils/appUpdate';

/** There is a new version, and loading it now could lose or disturb something. */
export function NieuweVersieBanner() {
  const outdated = useSyncExternalStore(onOutdatedChange, isOutdated);
  const { pathname } = useLocation();

  // Going to another page is a good moment: that one comes in the new version.
  const shown = useRef(pathname);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    reloadIfSafe();
  }, [pathname]);

  if (!outdated) return null;
  return (
    <nldd-banner variant="accent" size="sm" text="Er is een nieuwe versie van Bouwmeester.">
      <div slot="actions">
        <NlddButton text="Ververs" variant="neutral-tinted" size="sm" onClick={reloadNow} />
      </div>
    </nldd-banner>
  );
}
