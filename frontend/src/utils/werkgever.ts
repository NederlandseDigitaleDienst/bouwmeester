import type { Werkgever } from '@/types';

/**
 * Every employer with a color of its own has the same one on every screen and on
 * the orgplaat (`components/orgplaat/orgplaat.css`; the test holds them
 * together). The codes come from the API. The rest is gray, and the name always
 * stands beside it.
 */
export const WERKGEVER_KLEUREN = {
  bzk: 'lintblauw',
  ezk: 'mintgroen',
  odi: 'bruin',
  geo: 'paars',
  logius: 'roze',
  kvk: 'rood',
} as const;

export const werkgeverKleur = (w: Pick<Werkgever, 'kleur'>) =>
  WERKGEVER_KLEUREN[w.kleur as keyof typeof WERKGEVER_KLEUREN] ?? 'neutral';

/** Each employer once, the one with most people first. Nobody counts twice under one employer. */
export function verdeling(mensen: { id: string; werkgevers: Werkgever[] }[]): { werkgever: Werkgever; aantal: number }[] {
  const telling = new Map<string, { werkgever: Werkgever; mensen: Set<string> }>();
  for (const { id, werkgevers } of mensen) {
    for (const werkgever of werkgevers) {
      const rij = telling.get(werkgever.id) ?? { werkgever, mensen: new Set<string>() };
      rij.mensen.add(id);
      telling.set(werkgever.id, rij);
    }
  }
  return [...telling.values()]
    .map(({ werkgever, mensen: wie }) => ({ werkgever, aantal: wie.size }))
    .sort((a, b) => b.aantal - a.aantal || a.werkgever.kort.localeCompare(b.werkgever.kort, 'nl'));
}
