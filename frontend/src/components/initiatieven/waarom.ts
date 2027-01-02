import type { InitiatiefOnderwerp, Waarom } from '@/api/initiatiefBeleid';
import { NodeType } from '@/types';
import { opsomming } from '@/utils/tekst';

/** What one can work on, and what doing that is called. The same kinds as `WERKT_AAN` in the backend. */
export const WERKT_AAN: Partial<Record<NodeType, string>> = {
  [NodeType.PROBLEEM]: 'dat we verkennen',
  [NodeType.BELEIDSOPTIE]: 'die we verkennen',
  [NodeType.MAATREGEL]: 'die we uitvoeren',
  [NodeType.INSTRUMENT]: 'dat we uitvoeren',
};

/** "Past bij MijnOverheid Zakelijk · Gevonden op 'berichtenbox' en 'MOZa'". */
export function waaromTekst({ past_bij, termen }: Waarom): string[] {
  return [
    past_bij.length > 0 && `Past bij ${opsomming(past_bij.map((n) => n.titel))}`,
    termen.length > 0 && `Gevonden op ${opsomming(termen.map((t) => `‘${t}’`))}`,
  ].filter((deel): deel is string => !!deel);
}

/** "Doel: Zaken op één plek en 2 andere". The rest is in the window. */
export function doelTekst({ doelen }: InitiatiefOnderwerp): string | null {
  const [eerste, ...rest] = doelen;
  if (!eerste) return null;
  return `Doel: ${eerste.titel}${rest.length > 0 ? ` en ${rest.length} ${rest.length === 1 ? 'ander' : 'andere'}` : ''}`;
}
