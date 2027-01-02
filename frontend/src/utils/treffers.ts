/** Hoe een rij te vinden is: aan haar naam, aan een andere naam zoals een afkorting, of aan wat er nog bij staat. */
export interface Zoekwoorden {
  naam: string;
  aliases?: string | null;
  rest?: string | null;
}

/** Case and accents do not count, as in the menus of the design system. */
const fold = (text?: string | null) => (text ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

function rank({ naam, aliases, rest }: Zoekwoorden, q: string): number | null {
  const names = [fold(naam), fold(aliases)];
  if (names.includes(q)) return 0;
  if (names.some((n) => n.startsWith(q))) return 1;
  if (names.some((n) => n.includes(q))) return 2;
  return fold(rest).includes(q) ? 3 : null;
}

/**
 * What matches the search, best first: "odi" gives ODI before every name that
 * happens to have those letters in it. Equal matches keep their order, and an
 * empty search keeps everything.
 */
export function treffers<T>(rijen: readonly T[], zoek: string, woorden: (rij: T) => Zoekwoorden): T[] {
  const q = fold(zoek);
  if (!q) return [...rijen];
  return rijen
    .flatMap((rij) => {
      const r = rank(woorden(rij), q);
      return r === null ? [] : [{ rij, r }];
    })
    .sort((a, b) => a.r - b.r)
    .map(({ rij }) => rij);
}
