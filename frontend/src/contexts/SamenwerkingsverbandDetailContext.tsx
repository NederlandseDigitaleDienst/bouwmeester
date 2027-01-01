import { createContext, useContext } from 'react';
import { DETAIL_KEYS, useDetailStack, type DetailEntry } from '@/hooks/useDetailStack';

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

export function SamenwerkingsverbandDetailProvider({ children }: { children: React.ReactNode }) {
  const { top, stack, open: openSamenwerkingsverband, close } = useDetailStack<string>(DETAIL_KEYS.samenwerkingsverband, (id) => id);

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
