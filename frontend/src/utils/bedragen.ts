import { OPDRACHT_STATUS_LABELS, type OpdrachtStatus } from '@/types';
import { formatCurrency } from './format';

type Bedrag = number | string | null | undefined;

/**
 * Adds up amounts in whole cents, so that a total is exactly the sum of its
 * rows. The API sends decimals as strings, whatever the type says.
 */
export function somBedragen(values: Bedrag[]): number {
  const centen = values.reduce<number>((som, value) => som + Math.round((Number(value) || 0) * 100), 0);
  return centen / 100;
}

/**
 * Budget and gerealiseerd of a list of opdrachten, by the same rule as the
 * backend: the budget of a cancelled one is free again and does not count,
 * what was spent on it does.
 */
export function opdrachtTotalen(opdrachten: { status: string; budget?: Bedrag; gerealiseerd?: Bedrag }[]) {
  const geannuleerd = opdrachten.filter((o) => o.status === 'geannuleerd');
  return {
    budget: somBedragen(opdrachten.filter((o) => o.status !== 'geannuleerd').map((o) => o.budget)),
    gerealiseerd: somBedragen(opdrachten.map((o) => o.gerealiseerd)),
    geannuleerdBudget: somBedragen(geannuleerd.map((o) => o.budget)),
  };
}

const VELD_LABELS: Record<string, string> = {
  budget: 'Budget',
  gerealiseerd: 'Gerealiseerd',
  volgend_jaar_benodigd: 'Volgend jaar benodigd',
  volgend_jaar_aangevraagd: 'Volgend jaar aangevraagd',
  begrotingsjaar: 'Begrotingsjaar',
  status: 'Status',
};

export type Wijzigingen = Record<string, [string | null, string | null]>;

/** `{budget: ["100.00", "250.00"]}` as "Budget van € 100 naar € 250". */
export function wijzigingTekst(wijzigingen: Wijzigingen): string[] {
  const waarde = (veld: string, w: string | null) => {
    if (w == null) return 'leeg';
    if (veld === 'begrotingsjaar') return w;
    if (veld === 'status') return OPDRACHT_STATUS_LABELS[w as OpdrachtStatus] ?? w;
    return formatCurrency(w);
  };
  return Object.entries(wijzigingen).map(([veld, [oud, nieuw]]) => {
    const label = VELD_LABELS[veld] ?? veld;
    return oud == null
      ? `${label} ${waarde(veld, nieuw)}`
      : `${label} van ${waarde(veld, oud)} naar ${waarde(veld, nieuw)}`;
  });
}
