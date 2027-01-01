import type { KringBeheer } from '@/api/smoelenboek';

/** What the server accepts as the last part of an address: small letters, digits and dashes. */
export const toSlug = (naam: string) =>
  naam
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** The smoelenboeken an eenheid takes part in: put in itself, or through an eenheid above it. */
export function smoelenboekVan(
  eenheid: { id: string },
  eenheden: { id: string; parent_id?: string | null }[],
  kringen: KringBeheer[],
): { own: KringBeheer[]; above: { kring: KringBeheer; via: string }[] } {
  const parents = new Map(eenheden.map((e) => [e.id, e.parent_id]));
  const own = kringen.filter((k) => k.eenheden.some((e) => e.organisatie_eenheid_id === eenheid.id));
  const above: { kring: KringBeheer; via: string }[] = [];
  const seen = new Set([eenheid.id]);
  for (let id = parents.get(eenheid.id); id && !seen.has(id); id = parents.get(id)) {
    seen.add(id);
    for (const kring of kringen) {
      const via = kring.eenheden.find((e) => e.organisatie_eenheid_id === id && e.met_subeenheden);
      if (via && !own.includes(kring) && !above.some((a) => a.kring === kring)) above.push({ kring, via: via.naam });
    }
  }
  return { own, above };
}
