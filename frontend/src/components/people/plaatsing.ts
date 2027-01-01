import { DIENSTVERBAND_LABELS, type PersonOrganisatie } from '@/types';
import { periodeFoutmelding, todayISO } from '@/utils/dates';

/** An organisation chosen as employer. */
export interface GekozenWerkgever {
  id: string;
  naam: string;
}

export interface DienstverbandWaarden {
  /** `in_dienst`: employed by the organisation the eenheid is part of. Empty while nobody chose. */
  dienstverband: string;
  /** Who else employs them, for every other dienstverband. */
  werkgever: GekozenWerkgever | null;
}

/** What someone fills in about a placement, besides who and where. */
export interface PlaatsingWaarden extends DienstverbandWaarden {
  functie: string;
  start: string;
  eind: string;
}

const werkgeverVan = (p: PersonOrganisatie): GekozenWerkgever | null =>
  p.werkgever_eenheid_id ? { id: p.werkgever_eenheid_id, naam: p.werkgever_naam ?? '' } : null;

export const bestaandePlaatsing = (p: PersonOrganisatie): PlaatsingWaarden => ({
  dienstverband: p.dienstverband,
  werkgever: werkgeverVan(p),
  functie: p.functietitel ?? '',
  start: p.start_datum,
  eind: p.eind_datum ?? '',
});

/** A new one starts from what is known: who works for ODI in one team does so in the next. */
export function nieuwePlaatsing(andere: PersonOrganisatie[] = []): PlaatsingWaarden {
  const bekend = andere.find((p) => p.werkgever_eenheid_id);
  return {
    dienstverband: bekend?.dienstverband ?? 'in_dienst',
    werkgever: bekend ? werkgeverVan(bekend) : null,
    functie: '',
    start: todayISO(),
    eind: '',
  };
}

/** How someone can work in an eenheid of an organisation that does not employ them. */
export const WERKT_HIER_OPTIONS = Object.entries(DIENSTVERBAND_LABELS)
  .filter(([value]) => value !== 'in_dienst')
  .map(([value, label]) => ({ value, label }));

/** As the API takes it. An employer left behind under the own organisation does not go along. */
export const dienstverbandData = (w: DienstverbandWaarden) => ({
  dienstverband: w.dienstverband,
  werkgever_eenheid_id: w.dienstverband === 'in_dienst' ? null : (w.werkgever?.id ?? null),
});

export const plaatsingData = (w: PlaatsingWaarden) => ({
  ...dienstverbandData(w),
  functietitel: w.functie.trim() || null,
  start_datum: w.start,
  eind_datum: w.eind || null,
});

export const plaatsingFouten = (w: PlaatsingWaarden) => ({
  start: !w.start && 'Een eerste dag moet ingevuld zijn.',
  eind: periodeFoutmelding(w.start, w.eind),
});
