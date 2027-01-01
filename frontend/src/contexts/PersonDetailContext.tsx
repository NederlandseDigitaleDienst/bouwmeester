import { createContext, useContext, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';

interface PersonDetailContextValue {
  /** Opens the card of this person over whatever is on screen. */
  openPersonDetail: (personId: string) => void;
  personDetailId: string | null;
  closePersonDetail: () => void;
  /** Every open one, with its history entry. */
  personEntries: DetailEntry<unknown>[];
}

const PersonDetailContext = createContext<PersonDetailContextValue | null>(null);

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

/** Addresses that name a person: from search, the assistant and older links. */
const PERSON_PARAM: Record<string, string> = {
  '/people': 'person',
  '/organisatie': 'persoon',
  '/smoelenboek': 'persoon',
};

export function PersonDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open: openPersonDetail, arriveWith, close: closePersonDetail } = useDetailStack<string>();

  // The id leaves the address, so that closing the card and reloading does not
  // bring it back. No history step: there was no list before it to go back to.
  const location = useLocation();
  const navigate = useNavigate();
  const param = PERSON_PARAM[location.pathname];
  const linkedId = param ? new URLSearchParams(location.search).get(param) : null;
  useEffect(() => {
    if (!linkedId) return;
    arriveWith(linkedId);
    const rest = new URLSearchParams(location.search);
    rest.delete(param);
    navigate({ pathname: location.pathname, search: rest.toString() }, { replace: true, state: location.state });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedId]);

  return (
    <PersonDetailContext.Provider
      value={{ openPersonDetail, personDetailId: top?.item ?? null, closePersonDetail, personEntries: stack }}
    >
      {children}
    </PersonDetailContext.Provider>
  );
}
