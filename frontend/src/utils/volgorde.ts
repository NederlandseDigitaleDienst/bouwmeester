/** The list with item `i` one place up (-1) or down (1), or the same list where that is not possible. */
export function verplaatst<T>(lijst: T[], i: number, richting: -1 | 1): T[] {
  const j = i + richting;
  if (i < 0 || i >= lijst.length || j < 0 || j >= lijst.length) return lijst;
  const nieuw = [...lijst];
  [nieuw[i], nieuw[j]] = [nieuw[j], nieuw[i]];
  return nieuw;
}
