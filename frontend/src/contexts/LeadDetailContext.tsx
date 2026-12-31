import { createContext, useContext, useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';

interface LeadDetailContextValue {
  openLeadDetail: (leadId: string) => void;
  leadDetailId: string | null;
  closeLeadDetail: () => void;
  /** Every open one, with its history entry. */
  leadEntries: DetailEntry<unknown>[];
}

const LeadDetailContext = createContext<LeadDetailContextValue | null>(null);

export function useLeadDetail() {
  const ctx = useContext(LeadDetailContext);
  if (!ctx) throw new Error('useLeadDetail must be used within LeadDetailProvider');
  return ctx;
}

export function LeadDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open: openLeadDetail, arriveWith, close: closeLeadDetail } = useDetailStack<string>();
  const location = useLocation();

  // A navigation closes the open lead, unless it came with one to open: an
  // old `/leads?lead=…` link redirects to the lead's initiatief and passes
  // the lead along in the navigation state. Opening it from the page itself
  // would lose the race, because this parent effect runs after the child's.
  const pendingLeadId = (location.state as { openLead?: string } | null)?.openLead ?? null;
  useEffect(() => {
    if (pendingLeadId) arriveWith(pendingLeadId);
    // Keyed on the path: the pending lead is read once, on arrival.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  return (
    <LeadDetailContext.Provider
      value={{ openLeadDetail, leadDetailId: top?.item ?? null, closeLeadDetail, leadEntries: stack }}
    >
      {children}
    </LeadDetailContext.Provider>
  );
}
