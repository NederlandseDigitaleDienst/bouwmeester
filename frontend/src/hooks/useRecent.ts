import { useEffect } from 'react';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePhoneNavStore } from '@/store/phoneNav';

/** Remembers a detail page as recently opened, for "Meer" on a phone. Skipped until `text` is known. */
export function useRecent(to: string, text: string | undefined, kind: string): void {
  const { currentPersonId } = useCurrentPerson();
  const addRecent = usePhoneNavStore((s) => s.addRecent);
  useEffect(() => {
    if (currentPersonId && text) addRecent(currentPersonId, { to, text, kind });
  }, [currentPersonId, to, text, kind, addRecent]);
}
