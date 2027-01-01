import { useEffect } from 'react';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { usePhoneNavStore } from '@/store/phoneNav';

/**
 * Remembers what was opened, for "Meer" on a phone. `DetailVenster` does it for
 * every window; a page of one thing does it itself. Skipped until both the
 * address and the text are known.
 */
export function useRecent(to: string | undefined, text: string | undefined, kind: string, id?: string | null): void {
  const { currentPersonId } = useCurrentPerson();
  const addRecent = usePhoneNavStore((s) => s.addRecent);
  useEffect(() => {
    if (currentPersonId && to && text) addRecent(currentPersonId, { to, text, kind, ...(id ? { id } : {}) });
  }, [currentPersonId, to, text, kind, id, addRecent]);
}
