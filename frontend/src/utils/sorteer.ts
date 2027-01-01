export interface SortKeuze<T extends string = string> {
  value: T;
  label: string;
}

type Waarde = string | number | null | undefined;

/** Wat leeg is staat altijd achteraan, welke kant de lijst ook op gaat. */
function vergelijk(a: Waarde, b: Waarde, aflopend: boolean): number {
  const leegA = a == null || a === '';
  const leegB = b == null || b === '';
  if (leegA || leegB) return Number(leegA) - Number(leegB);
  const uit = typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'nl');
  return aflopend ? -uit : uit;
}

/**
 * Een lijst op één waarde gesorteerd, als nieuwe lijst. Wat gelijk is houdt de
 * volgorde die het had. Een datum (ISO) sorteert als tekst vanzelf goed.
 */
export function sorteer<T>(rijen: readonly T[], waarde: (rij: T) => Waarde, aflopend = false): T[] {
  return [...rijen].sort((a, b) => vergelijk(waarde(a), waarde(b), aflopend));
}
