import type { MattermostChannelLink } from '@/api/mattermostChannels';

type Scope = MattermostChannelLink['scope_type'];

/** What a linked channel can do, in the order and with the words of every screen. Per scope the same as `SWITCHES` in the backend. */
export const KANAAL_DOET = [
  { key: 'casus_updates_enabled', label: 'Voortgang in dit kanaal', scopes: ['casus'] },
  { key: 'auto_note_enabled', label: 'Berichten als notities', scopes: ['lead'] },
  { key: 'suggest_leads_enabled', label: 'Leads voorstellen', scopes: ['initiatief'] },
  { key: 'standup_enabled', label: 'Volg als stand-up', scopes: ['initiatief'] },
  // What matches a search term of the initiatief, each on its own and off at
  // first: a channel linked for leads did not ask for every Kamerstuk, and one
  // that follows the Kamer did not ask for news.
  { key: 'parlementaire_alerts_enabled', label: 'Kamerstukken', scopes: ['initiatief', 'lead'] },
  { key: 'nieuws_alerts_enabled', label: 'Nieuws', scopes: ['initiatief', 'lead'] },
  // Staatscourant, Staatsblad and Tractatenblad: what was decided, no proposals.
  { key: 'bekendmakingen_alerts_enabled', label: 'Bekendmakingen', scopes: ['initiatief', 'lead'] },
] as const satisfies ReadonlyArray<{ key: keyof MattermostChannelLink; label: string; scopes: readonly Scope[] }>;

export type KanaalSchakelaar = (typeof KANAAL_DOET)[number]['key'];

/** The switches a channel of this kind has. */
export const schakelaarsVan = (scope: Scope) => KANAAL_DOET.filter((s) => (s.scopes as readonly Scope[]).includes(scope));
