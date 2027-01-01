import { createContext, useContext } from 'react';
import { useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';
import { useLinkedDetail } from '@/hooks/useLinkedDetail';

interface SamenwerkingsverbandDetailContextValue {
  openSamenwerkingsverband: (id: string) => void;
  samenwerkingsverbandId: string | null;
  closeSamenwerkingsverband: () => void;
  /** Every open one, with its history entry. */
  samenwerkingsverbandEntries: DetailEntry<unknown>[];
}

const SamenwerkingsverbandDetailContext = createContext<SamenwerkingsverbandDetailContextValue | null>(null);

export function useSamenwerkingsverbandDetail() {
  const ctx = useContext(SamenwerkingsverbandDetailContext);
  if (!ctx) throw new Error('useSamenwerkingsverbandDetail must be used within SamenwerkingsverbandDetailProvider');
  return ctx;
}

/** Where `SamenwerkingsverbandRedirect` sends `/samenwerkingsverbanden/<id>`. */
const PARAMS = { '/samenwerkingsverbanden': 'verband' };

export function SamenwerkingsverbandDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open: openSamenwerkingsverband, arriveWith, close } = useDetailStack<string>();
  useLinkedDetail(PARAMS, arriveWith);

  return (
    <SamenwerkingsverbandDetailContext.Provider
      value={{
        openSamenwerkingsverband,
        samenwerkingsverbandId: top?.item ?? null,
        closeSamenwerkingsverband: close,
        samenwerkingsverbandEntries: stack,
      }}
    >
      {children}
    </SamenwerkingsverbandDetailContext.Provider>
  );
}
