import { createContext, useContext, useEffect, useId } from 'react';

/** Waar een veld meldt dat er tekst in staat die nog niet bewaard is. */
export const OngeslagenContext = createContext<{ meld: (veld: string, open: boolean) => void } | null>(null);

/** Het venster eromheen vraagt bij sluiten eerst of de tekst weg mag. */
export function useOngeslagen(gewijzigd: boolean) {
  const meld = useContext(OngeslagenContext)?.meld;
  const veld = useId();
  useEffect(() => {
    if (!meld || !gewijzigd) return;
    meld(veld, true);
    return () => meld(veld, false);
  }, [meld, veld, gewijzigd]);
}
