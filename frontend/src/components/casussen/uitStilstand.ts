import type { Casus, CasusUpdate } from '@/types';

/**
 * Wat er bij een nieuwe fase meegaat als de casus stilligt: uit de koelkast
 * of heropenen, in dezelfde wijziging.
 */
export function uitStilstand(casus: Casus): Pick<CasusUpdate, 'uit_koelkast' | 'heropen'> {
  if (casus.afgewezen_sinds) return { heropen: true };
  if (casus.koelkast_sinds) return { uit_koelkast: true };
  return {};
}
