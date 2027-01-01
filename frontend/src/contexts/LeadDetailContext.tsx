import { createContext, useContext } from 'react';
import { DETAIL_KEYS, useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';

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
  const { top, stack, open: openLeadDetail, close: closeLeadDetail } = useDetailStack<string>(DETAIL_KEYS.lead, (id) => id);

  return (
    <LeadDetailContext.Provider
      value={{ openLeadDetail, leadDetailId: top?.item ?? null, closeLeadDetail, leadEntries: stack }}
    >
      {children}
    </LeadDetailContext.Provider>
  );
}
