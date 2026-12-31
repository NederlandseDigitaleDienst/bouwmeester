import { createContext, useContext, useState, useMemo, useCallback, useEffect } from 'react';
import type { ReactNode } from 'react';
import { usePeople } from '@/hooks/usePeople';
import { useAuth } from '@/contexts/AuthContext';
import type { Person } from '@/types';
import { ApiError } from '@/api/client';

const STORAGE_KEY = 'current-person-id';
// Read by the backend in dev mode only: requests then run with this person's
// rights instead of "everything allowed".
const DEV_PERSON_COOKIE = 'bm_dev_person';

function writeDevPersonCookie(id: string | null) {
  document.cookie = id
    ? `${DEV_PERSON_COOKIE}=${id}; path=/; SameSite=Lax`
    : `${DEV_PERSON_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
}

interface CurrentPersonContextValue {
  /** The active person (the SSO-linked user, or the dev-mode selection). */
  currentPerson: Person | null;
  /**
   * Their id, known as soon as the login is. `currentPerson` only exists once
   * the whole people list is in, so a query that needs no more than "who am I"
   * waits on this one.
   */
  currentPersonId: string | null;
  /** Dev mode only: select a person by ID (persisted to localStorage). */
  setDevPersonId: (id: string | null) => void;
  /** All people (for the dev-mode picker). */
  people: Person[];
}

const CurrentPersonContext = createContext<CurrentPersonContextValue>({
  currentPerson: null,
  currentPersonId: null,
  setDevPersonId: () => {},
  people: [],
});

export function CurrentPersonProvider({ children }: { children: ReactNode }) {
  const { oidcConfigured, person: authPerson, viewAsNonAdmin } = useAuth();
  const { data: people, error: peopleError } = usePeople();

  // The SSO-linked person ID (from auth context)
  const authPersonId = oidcConfigured ? (authPerson?.id ?? null) : null;

  // Dev mode only: localStorage-backed person selection.
  const [devPersonId, setDevPersonIdState] = useState<string | null>(() => {
    if (!oidcConfigured) {
      const stored = localStorage.getItem(STORAGE_KEY);
      writeDevPersonCookie(stored);
      return stored;
    }
    return null;
  });

  const setDevPersonId = useCallback(
    (id: string | null) => {
      // Only effective in dev mode (no OIDC)
      if (oidcConfigured) return;
      setDevPersonIdState(id);
      if (id) {
        localStorage.setItem(STORAGE_KEY, id);
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
      writeDevPersonCookie(id);
      // Every cached answer belonged to the previous person.
      window.location.reload();
    },
    [oidcConfigured],
  );

  // A picked person who is gone from the list (removed, out of view after the
  // org changed, or without the right to see anyone) would keep sending the
  // cookie while the picker shows nobody: the backend then runs with rights
  // the UI does not show.
  const goneFromList = !!people && !people.some((p) => p.id === devPersonId);
  const deniedList = peopleError instanceof ApiError && peopleError.status === 403;
  const stalePick = !oidcConfigured && !!devPersonId && (goneFromList || deniedList);
  useEffect(() => {
    if (stalePick) setDevPersonId(null);
  }, [stalePick, setDevPersonId]);

  // In SSO mode, use the authenticated person; in dev mode, use localStorage selection.
  const effectiveId = oidcConfigured ? authPersonId : devPersonId;

  const currentPerson = useMemo(() => {
    const found = (people ?? []).find((p) => p.id === effectiveId) ?? null;
    if (found && viewAsNonAdmin) {
      return { ...found, is_admin: false };
    }
    return found;
  }, [people, effectiveId, viewAsNonAdmin]);

  const value = useMemo(
    () => ({
      currentPerson,
      currentPersonId: effectiveId,
      setDevPersonId,
      people: people ?? [],
    }),
    [currentPerson, effectiveId, setDevPersonId, people],
  );

  return (
    <CurrentPersonContext.Provider value={value}>
      {children}
    </CurrentPersonContext.Provider>
  );
}

export function useCurrentPerson() {
  return useContext(CurrentPersonContext);
}
