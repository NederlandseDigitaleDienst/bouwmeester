/**
 * Where initiatieven and their leads live in the app.
 *
 * Leads used to have their own page at `/leads`, filtered by initiatief. The
 * initiatief is the thing people open now, and its leads are its first tab,
 * so every link to "the leads" goes through here.
 */

export const INITIATIEVEN_PATH = '/initiatieven';

export type InitiatiefTab =
  | 'leads'
  | 'casussen'
  | 'updates'
  | 'mensen'
  | 'beleid'
  | 'instellingen';

const INITIATIEF_TABS: readonly InitiatiefTab[] = [
  'leads',
  'casussen',
  'updates',
  'mensen',
  'beleid',
  'instellingen',
];

export function isInitiatiefTab(value: string | undefined): value is InitiatiefTab {
  return !!value && (INITIATIEF_TABS as readonly string[]).includes(value);
}

/**
 * Tabs that became a view of another tab. Links to them are out there, in
 * chats and bookmarks, so they keep working.
 */
const FORMER_TABS: Record<string, { tab: InitiatiefTab; weergave?: string }> = {
  signalen: { tab: 'beleid' },
  backlog: { tab: 'casussen', weergave: 'backlog' },
  regelritme: { tab: 'casussen', weergave: 'regelritme' },
  rollen: { tab: 'mensen', weergave: 'cirkel' },
};

/** Where a link to a former tab goes now, with the rest of its query; null for anything else. */
export function formerTabTarget(id: string, tab: string | undefined, search: string): string | null {
  const now = tab && Object.hasOwn(FORMER_TABS, tab) ? FORMER_TABS[tab] : undefined;
  if (!now) return null;
  const params = new URLSearchParams(search);
  // The roles had a view of their own (`?weergave=lijst`), which still exists.
  if (now.weergave && !(tab === 'rollen' && params.get('weergave') === 'lijst')) params.set('weergave', now.weergave);
  return [initiatiefPath(id, now.tab), params.toString()].filter(Boolean).join('?');
}

/** The leads tab is the default, so its URL carries no tab segment. */
export function initiatiefPath(id: string, tab: InitiatiefTab = 'leads'): string {
  return tab === 'leads' ? `${INITIATIEVEN_PATH}/${id}` : `${INITIATIEVEN_PATH}/${id}/${tab}`;
}

/** A casus is opened on the tab RegelReis of its initiatief. */
export function casusPath(initiatiefId: string, casusId: string): string {
  return `${initiatiefPath(initiatiefId, 'casussen')}?casus=${casusId}`;
}

/** An onderzoeksvraag opens in its window, over the backlog of its initiatief. */
export function vraagPath(initiatiefId: string, vraagId: string): string {
  return `${initiatiefPath(initiatiefId, 'casussen')}?weergave=backlog&vraag=${vraagId}`;
}

/**
 * Pages where a dropped file becomes a new lead: the overview and an
 * initiatief's leads tab. Its other tabs are about something else, and a drop
 * there turning into a lead would surprise.
 */
export function isLeadDropPath(pathname: string): boolean {
  const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  if (parts[0] !== INITIATIEVEN_PATH.slice(1)) return false;
  return parts.length <= 2 || parts[2] === 'leads';
}
