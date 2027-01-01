import { createContext, useCallback, useContext } from 'react';
import { useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';
import { useLinkedDetail } from '@/hooks/useLinkedDetail';

interface OpdrachtDetailContextValue {
  openOpdrachtDetail: (id: string, parentLabel?: string) => void;
  opdrachtDetailId: string | null;
  opdrachtParentLabel: string | null;
  closeOpdrachtDetail: () => void;
  /** Every open one, with its history entry. */
  opdrachtEntries: DetailEntry<unknown>[];
}

const OpdrachtDetailContext = createContext<OpdrachtDetailContextValue | null>(null);

export function useOpdrachtDetail() {
  const ctx = useContext(OpdrachtDetailContext);
  if (!ctx) throw new Error('useOpdrachtDetail must be used within OpdrachtDetailProvider');
  return ctx;
}

const PARAMS = { '/opdrachten': 'opdracht' };

export function OpdrachtDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open, arriveWith, close: closeOpdrachtDetail } = useDetailStack<{ id: string; label?: string }>();
  const openOpdrachtDetail = useCallback((id: string, label?: string) => open({ id, label }), [open]);
  useLinkedDetail(PARAMS, (id) => arriveWith({ id }));

  return (
    <OpdrachtDetailContext.Provider
      value={{
        openOpdrachtDetail,
        opdrachtDetailId: top?.item.id ?? null,
        opdrachtParentLabel: top?.item.label ?? null,
        closeOpdrachtDetail,
        opdrachtEntries: stack,
      }}
    >
      {children}
    </OpdrachtDetailContext.Provider>
  );
}
