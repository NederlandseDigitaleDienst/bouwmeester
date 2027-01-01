import { apiGet, apiPost } from './client';

/** A change an agent proposes. Nothing happens until a super admin approves it. */
export interface OrganisatieVoorstel {
  id: string;
  soort: 'plaatsing' | 'einde_plaatsing' | 'functie' | 'leidinggevende';
  person_id: string;
  person_naam: string;
  person_email: string | null;
  person_functie: string | null;
  eenheid_naam: string | null;
  eenheid_onder: string | null;
  dienstverband: string | null;
  functie: string | null;
  /** The first day, or the last one when a placement ends. */
  datum: string | null;
  huidige_leidinggevende: string | null;
  geeft_rechten: boolean;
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
