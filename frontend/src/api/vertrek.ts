import { apiGet, apiPost } from './client';

export interface FunctieInEenheid {
  eenheid_id: string;
  eenheid_naam: string;
  /** What it is a part of, in short: "NLDD". Shown through `eenheidNaam`. */
  onderdeel_van?: string | null;
  functietitel: string | null;
  sinds: string;
}

/** Someone who left according to a public source, and still has a place in the app. */
export interface Vertrek {
  id: string;
  person_id: string;
  naam: string;
  functie: string | null;
  kop: string;
  url: string;
  gepubliceerd: string;
  /** Empty when the source gives no date. */
  per: string | null;
  plaatsingen: FunctieInEenheid[];
  leidt: FunctieInEenheid[];
}

export const getVertrokken = () => apiGet<Vertrek[]>('/api/admin/vertrek');

export const bevestigVertrek = (id: string, per: string) => apiPost(`/api/admin/vertrek/${id}/bevestig`, { per });

export const wijsVertrekAf = (id: string) => apiPost(`/api/admin/vertrek/${id}/wijs-af`, {});
