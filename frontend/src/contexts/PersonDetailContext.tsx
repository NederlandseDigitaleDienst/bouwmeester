import { createContext, useContext, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DETAIL_KEYS, useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';

interface PersonDetailContextValue {
  /** Opens the card of this person over whatever is on screen. */
  openPersonDetail: (personId: string) => void;
  personDetailId: string | null;
  closePersonDetail: () => void;
  /** Every open one, with its history entry. */
  personEntries: DetailEntry<unknown>[];
}

/** A page with the card in its own address, such as Mensen, puts its own `openPersonDetail` in here. */
export const PersonDetailContext = createContext<PersonDetailContextValue | null>(null);

/** For a page without the provider, such as the public page of an initiatief. */
const NOOP_PERSON_DETAIL: PersonDetailContextValue = {
  openPersonDetail: () => {},
  personDetailId: null,
  closePersonDetail: () => {},
  personEntries: [],
};

export function usePersonDetail() {
  return useContext(PersonDetailContext) ?? NOOP_PERSON_DETAIL;
}

/** `/organisatie?persoon=` from search, the assistant and older links: the same card, under the name it has everywhere. */
function useOldPersonLink() {
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  const id = pathname === '/organisatie' ? new URLSearchParams(search).get('persoon') : null;
  useEffect(() => {
    if (!id) return;
    const next = new URLSearchParams(search);
    next.delete('persoon');
    next.set(DETAIL_KEYS.persoon, id);
    navigate({ pathname, search: next.toString() }, { replace: true, state });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
}

export function PersonDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open: openPersonDetail, close: closePersonDetail } = useDetailStack<string>(
    DETAIL_KEYS.persoon,
    (id) => id,
  );
  useOldPersonLink();

  return (
    <PersonDetailContext.Provider
      value={{ openPersonDetail, personDetailId: top?.item ?? null, closePersonDetail, personEntries: stack }}
    >
      {children}
    </PersonDetailContext.Provider>
  );
}
