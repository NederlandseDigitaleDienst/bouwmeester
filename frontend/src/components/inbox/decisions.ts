import type { AdminPart, AdminPartId } from '@/components/admin/useAdminParts';
import type { Notification } from '@/types';

/** What a part of Beheer asks, for one thing with a name and for more. */
const ASKS: Partial<Record<AdminPartId, { one: (name: string) => string; more: string }>> = {
  requests: { one: (name) => `Toegangsverzoek van ${name}`, more: 'toegangsverzoeken' },
  placements: { one: (name) => `Teamverzoek van ${name}`, more: 'teamverzoeken' },
  voorstellen: { one: (name) => `Voorstel over ${name}`, more: 'voorstellen om te beoordelen' },
  vertrokken: { one: (name) => `${name} is waarschijnlijk vertrokken`, more: 'mensen zijn waarschijnlijk vertrokken' },
  reconciliation: { one: (name) => `${name} staat er misschien dubbel in`, more: 'eenheden staan er misschien dubbel in' },
  'sync-status': { one: (name) => `Controleer wat er binnenkwam: ${name}`, more: 'bronnen wachten op controle' },
};

export interface Decision {
  id: AdminPartId;
  icon: string;
  text: string;
  /** Who it is about, when the text only counts them. */
  names: string;
}

/** What waits for a decision in Beheer, one row for each kind. Only the parts this person may use are in `parts`. */
export function decisionsOf(parts: AdminPart[]): Decision[] {
  return parts.flatMap(({ id, icon, label, waiting }) => {
    if (waiting.length === 0) return [];
    const ask = ASKS[id];
    const [first] = waiting;
    if (waiting.length === 1 && first && ask) return [{ id, icon, text: ask.one(first), names: '' }];
    return [{ id, icon, text: `${waiting.length} ${ask?.more ?? label.toLowerCase()}`, names: [...new Set(waiting)].filter(Boolean).join(', ') }];
  });
}

/** The part of Beheer where the thing a notification reports is decided. */
function partOf({ type, title }: Pick<Notification, 'type' | 'title'>): AdminPartId | null {
  if (type === 'access_request') return 'requests';
  if (type === 'placement_request') return 'placements';
  if (type === 'organisatie_voorstellen') return 'voorstellen';
  if (type === 'people_left') return 'vertrokken';
  if (type !== 'sync_alert') return null;
  // Until 1 January 2027 everything the syncs report had this one type.
  if (title.includes('vertrokken')) return 'vertrokken';
  if (/dubbel|reconciliation/i.test(title)) return 'reconciliation';
  return title.startsWith('Ophalen tegengehouden') ? 'sync-status' : null;
}

/**
 * How what a notification asked stands now, from the thing itself and not from
 * whether someone read about it. `null` when it asks for no decision, or when
 * this person may not see how it stands.
 */
export function decisionState(notification: Pick<Notification, 'type' | 'title'>, parts: AdminPart[]): 'open' | 'done' | null {
  const id = partOf(notification);
  const part = id && parts.find((p) => p.id === id);
  // Who leads an eenheid has this part only while a proposal waits for them.
  if (!part && id === 'voorstellen') return 'done';
  if (!part || part.failed) return null;
  // These are about one person or source, and the title ends with its name.
  const aboutOne = id === 'requests' || id === 'placements' || id === 'sync-status';
  const open = aboutOne ? part.waiting.some((name) => name && notification.title.endsWith(`: ${name}`)) : part.waiting.length > 0;
  return open ? 'open' : 'done';
}
