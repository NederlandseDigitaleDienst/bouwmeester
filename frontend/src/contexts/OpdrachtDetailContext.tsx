import { createContext, useCallback, useContext } from 'react';
import { DETAIL_KEYS, useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';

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

export function OpdrachtDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open, close: closeOpdrachtDetail } = useDetailStack<{ id: string; label?: string }>(
    DETAIL_KEYS.opdracht,
    (id) => ({ id }),
  );
  const openOpdrachtDetail = useCallback((id: string, label?: string) => open({ id, label }), [open]);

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
