import type { StilstandDoor } from '@/types';

export type StilstandSoort = 'koelkast' | 'afgewezen';

/**
 * Het label op het kaartje: wiens keuze het was. De koelkast blijft één
 * kolom; zette de organisatie iets erin, dan heet het een waakvlam.
 */
export function stilstandLabel(soort: StilstandSoort, door: StilstandDoor): string {
  if (door === 'ons') return 'Door ons';
  return soort === 'koelkast' ? 'Waakvlam: organisatie' : 'Door organisatie';
}

/** Is dit een kolom waar een toelichting bij hoort? */
export function isStilstand(kolom: string): kolom is StilstandSoort {
  return kolom === 'koelkast' || kolom === 'afgewezen';
}
