import type { Werkgever } from '@/types';
import { apiGet, apiPost } from './client';

/** A change an agent proposes. Nothing happens until someone approves it. */
export interface OrganisatieVoorstel {
  id: string;
  soort:
    | 'plaatsing'
    | 'plaatsing_wijzigen'
    | 'einde_plaatsing'
    | 'plaatsing_verwijderen'
    | 'functie'
    | 'naam'
    | 'leidinggevende'
    | 'leidinggevende_weg'
    | 'email_toevoegen'
    | 'email_verwijderen';
  person_id: string;
  person_naam: string;
  person_email: string | null;
  person_functie: string | null;
  eenheid_naam: string | null;
  eenheid_onder: string | null;
  dienstverband: string | null;
  in_dienst_bij: Werkgever | null;
  /** What someone does in this eenheid. */
  functietitel: string | null;
  /** Empty when the functie goes away. */
  functie: string | null;
  naam: string | null;
  email: string | null;
  /** Per field of the placement what it is and what it becomes. */
  wijzigingen: Record<string, [string | null, string | null]> | null;
  /** The first day, or the last one when a placement ends. */
  datum: string | null;
  eind_datum: string | null;
  /** Who else leads the eenheid, and goes on doing so. */
  andere_leidinggevenden: string[];
  /** Where else this person stands and stays, against the eenheid of the proposal. */
  andere_plekken: { eenheid_naam: string; ligging: 'zelfde' | 'eronder' | 'erboven' | 'elders' }[];
  geeft_rechten: boolean;
  /** Whether someone can log in with `email` right away. */
  op_toegangslijst: boolean | null;
  /** For a super admin: who else decides on it now. */
  ligt_bij: { id: string; naam: string } | null;
  /** For a super admin: who it can be handed to. */
  kan_naar: { id: string; naam: string; mattermost: boolean }[];
  toelichting: string;
  bron_url: string | null;
  ingediend_door: string | null;
}

export interface VoorstelUitkomst {
  id: string;
  gelukt: boolean;
  reden: string | null;
}

export type Besluit = 'goedkeuren' | 'afwijzen';

export const getVoorstellen = () => apiGet<OrganisatieVoorstel[]>('/api/organisatie-voorstellen');

export const beslisVoorstellen = (besluit: Besluit, ids: string[]) =>
  apiPost<VoorstelUitkomst[]>(`/api/organisatie-voorstellen/${besluit}`, { ids });

/** Let someone else decide on these, or take them back with `null`. */
export const geefVoorstellenDoor = (ids: string[], personId: string | null) =>
  apiPost<VoorstelUitkomst[]>('/api/organisatie-voorstellen/doorgeven', { ids, person_id: personId });
