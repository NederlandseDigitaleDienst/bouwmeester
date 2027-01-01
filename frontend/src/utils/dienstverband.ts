import { DIENSTVERBAND_LABELS, type Werkgever } from '@/types';
import { formatDateShort, todayISO } from '@/utils/dates';

/**
 * How someone works in an eenheid, when that is worth saying: not for who is
 * simply in dienst, nor for "Extern" without an employer, which is what a
 * public source puts on everyone.
 */
export function werktHierTekst(dienstverband?: string | null, inDienstBij?: Werkgever | boolean | null): string | undefined {
  if (!dienstverband || dienstverband === 'in_dienst') return undefined;
  if (dienstverband === 'extern' && !inDienstBij) return undefined;
  return DIENSTVERBAND_LABELS[dienstverband] ?? dienstverband;
}

/** Both at once, for a line of text: "Op opdracht, in dienst bij ODI". */
export function dienstverbandTekst(dienstverband: string, werkgever?: string | null): string {
  const label = DIENSTVERBAND_LABELS[dienstverband] ?? dienstverband;
  if (!werkgever) return label;
  return dienstverband === 'in_dienst' ? `In dienst bij ${werkgever}` : `${label}, in dienst bij ${werkgever}`;
}

/** "Sinds 1 jan 2027", "Vanaf 1 feb 2027" or "1 jan 2027 t/m 30 jun 2027". */
export function plaatsingPeriode(start: string, eind?: string | null): string {
  if (eind) return `${formatDateShort(start)} t/m ${formatDateShort(eind)}`;
  return `${start > todayISO() ? 'Vanaf' : 'Sinds'} ${formatDateShort(start)}`;
}

const VELD_LABELS: Record<string, string> = {
  dienstverband: 'Werkt hier',
  werkgever: 'In dienst bij',
  functietitel: 'Functie hier',
  start_datum: 'Eerste dag',
  eind_datum: 'Laatste dag',
};

/** `{werkgever: [null, "ODI"]}` as "In dienst bij: ODI". */
export function plaatsingWijzigingTekst(wijzigingen: Record<string, [string | null, string | null]>): string[] {
  const waarde = (veld: string, w: string | null) => {
    if (w == null) return 'leeg';
    if (veld === 'dienstverband') return DIENSTVERBAND_LABELS[w] ?? w;
    return veld.endsWith('_datum') ? formatDateShort(w) : w;
  };
  return Object.entries(wijzigingen).map(([veld, [oud, nieuw]]) => {
    const label = VELD_LABELS[veld] ?? veld;
    return oud == null ? `${label}: ${waarde(veld, nieuw)}` : `${label}: van ${waarde(veld, oud)} naar ${waarde(veld, nieuw)}`;
  });
}
