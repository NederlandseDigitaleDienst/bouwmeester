import { useEffect, useState } from 'react';
import { verplaatst } from '@/utils/volgorde';

/**
 * A list of settings that is edited as a whole and saved at once. After saving
 * or a reload it follows the list of the server.
 */
export function useLijstBewerken<T extends object>(geldend: T[]) {
  const [lijst, setLijst] = useState<T[]>(geldend);
  const sleutel = JSON.stringify(geldend);
  useEffect(() => {
    setLijst(JSON.parse(sleutel) as T[]);
  }, [sleutel]);

  return {
    lijst,
    zet: (i: number, deel: Partial<T>) => setLijst((nu) => nu.map((x, j) => (j === i ? { ...x, ...deel } : x))),
    verplaats: (i: number, richting: -1 | 1) => setLijst((nu) => verplaatst(nu, i, richting)),
    haalWeg: (i: number) => setLijst((nu) => nu.filter((_, j) => j !== i)),
    voegToe: (maak: (nu: T[]) => T) => setLijst((nu) => [...nu, maak(nu)]),
    herstel: () => setLijst(geldend),
  };
}

/** An id for a new item in such a list: small letters, digits and _. */
export function nieuwId(soort: string): string {
  return `${soort}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
