import { createContext, useContext } from 'react';
import { useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';
import { useLinkedDetail } from '@/hooks/useLinkedDetail';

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

/** Addresses that name a person: from search, the assistant and older links. */
const PERSON_PARAM: Record<string, string> = { '/organisatie': 'persoon' };

export function PersonDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open: openPersonDetail, arriveWith, close: closePersonDetail } = useDetailStack<string>();

  useLinkedDetail(PERSON_PARAM, arriveWith);

  return (
    <PersonDetailContext.Provider
      value={{ openPersonDetail, personDetailId: top?.item ?? null, closePersonDetail, personEntries: stack }}
    >
      {children}
    </PersonDetailContext.Provider>
  );
}
