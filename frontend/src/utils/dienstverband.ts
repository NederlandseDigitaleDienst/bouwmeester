import { DIENSTVERBAND_LABELS } from '@/types';
import { formatDateShort, todayISO } from '@/utils/dates';

const MET_WERKGEVER: Record<string, string> = {
  op_opdracht: 'Op opdracht vanuit',
  gedetacheerd: 'Gedetacheerd vanuit',
  ingehuurd: 'Ingehuurd via',
  extern: 'Extern, in dienst bij',
};

/** How someone works somewhere: "Op opdracht vanuit ODI". */
export function dienstverbandTekst(dienstverband: string, werkgever?: string | null): string {
  const label = DIENSTVERBAND_LABELS[dienstverband] ?? dienstverband;
  if (!werkgever || dienstverband === 'in_dienst') return label;
  return `${MET_WERKGEVER[dienstverband] ?? `${label}, in dienst bij`} ${werkgever}`;
}

/**
 * The same for a list of people, and only where it sets someone apart: not for
 * who is simply in dienst, nor for "Extern" without an employer, which is what
 * a public source puts on everyone.
 */
export function afwijkendDienstverband(p: { dienstverband?: string | null; werkgever_naam?: string | null }): string | undefined {
  if (!p.dienstverband || p.dienstverband === 'in_dienst') return undefined;
  if (p.dienstverband === 'extern' && !p.werkgever_naam) return undefined;
  return dienstverbandTekst(p.dienstverband, p.werkgever_naam);
}

/** "Sinds 1 jan 2027", "Vanaf 1 feb 2027" or "1 jan 2027 t/m 30 jun 2027". */
export function plaatsingPeriode(start: string, eind?: string | null): string {
  if (eind) return `${formatDateShort(start)} t/m ${formatDateShort(eind)}`;
  return `${start > todayISO() ? 'Vanaf' : 'Sinds'} ${formatDateShort(start)}`;
}

const VELD_LABELS: Record<string, string> = {
  dienstverband: 'Dienstverband',
  werkgever: 'In dienst bij',
  functietitel: 'Functie in dit team',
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
