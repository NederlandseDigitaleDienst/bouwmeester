import type { SyncChange, SyncRun, SyncSource, SyncState } from '@/api/syncStatus';
import { formatDateShort, timeAgo } from '@/utils/dates';

/** What a run or a change of a sync says on the screen. */

const count = new Intl.NumberFormat('nl-NL');

export const STATE_TAG: Partial<Record<SyncState, { text: string; color: 'critical' | 'warning' | 'neutral' }>> = {
  failed: { text: 'Mislukt', color: 'critical' },
  held: { text: 'Tegengehouden', color: 'warning' },
  overdue: { text: 'Loopt achter', color: 'warning' },
};

export const isBusy = (source: SyncSource) => source.state === 'running' || source.state === 'queued';
export const needsAttention = (source: SyncSource) => source.state in STATE_TAG;

export function inUseText(source: SyncSource): string {
  return `${count.format(source.in_use)} ${source.in_use_label}`;
}

/** "3 toegevoegd, 1 beëindigd", or that nothing changed. */
export function runResult(run: SyncRun): string {
  if (run.status === 'held') return 'Tegengehouden';
  if (run.status === 'failed') return 'Mislukt';
  if (run.status === 'aborted') return 'Afgebroken';
  if (run.status !== 'ok') return 'Bezig';
  const parts = [
    [run.added, 'toegevoegd'],
    [run.changed, 'bijgewerkt'],
    [run.ended, 'beëindigd'],
  ]
    .filter(([n]) => n)
    .map(([n, what]) => `${count.format(n as number)} ${what}`);
  return parts.length > 0 ? parts.join(', ') : 'Niets veranderd';
}

export function lastRunText(source: SyncSource): string {
  if (source.state === 'running') return 'Wordt nu opgehaald';
  if (source.state === 'queued') return 'Staat klaar om op te halen';
  if (!source.last_good_at) {
    // Een vaste lijst heeft geen ritme: er is niets blijven liggen.
    return source.every_hours === null ? 'Vaste lijst' : 'Nog niet opgehaald';
  }
  return `Opgehaald ${timeAgo(source.last_good_at).toLowerCase()}`;
}

export function rhythmText(everyHours: number | null): string {
  if (everyHours === null) return 'Alleen als je het vraagt';
  if (everyHours === 24) return 'Elke dag';
  if (everyHours === 168) return 'Elke week';
  return `Elke ${everyHours} uur`;
}

const ACTIONS: Record<string, string> = {
  add: 'Toegevoegd',
  soft_delete: 'Beëindigd',
  rename: 'Hernoemd',
  move: 'Verplaatst',
  enrich: 'Aangevuld',
  conflict: 'Mogelijk dubbel',
  merge: 'Samengevoegd',
};

const FIELDS: Record<string, string> = {
  oin: 'OIN',
  fte_aantal: 'fte',
  kvk_nummer: 'KvK-nummer',
  website: 'website',
  wikidata_qid: 'Wikidata',
};

const textOf = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : undefined);

/** The name of what changed, also when the row itself is gone by now. */
export function changeSubject(change: SyncChange): string {
  return change.onderwerp ?? textOf(change.after?.naam) ?? textOf(change.before?.naam) ?? 'Inmiddels verwijderd';
}

function changeDetail({ action, before, after, organisatie }: SyncChange): string | undefined {
  if (action === 'rename') {
    const old = textOf(before?.naam);
    return old && `heette ${old}`;
  }
  if (action === 'enrich') {
    const gained = after?.domeinen;
    const lost = before?.domeinen;
    if (Array.isArray(gained) || Array.isArray(lost)) {
      return [
        Array.isArray(gained) && `erbij: ${gained.join(', ')}`,
        Array.isArray(lost) && `eraf: ${lost.join(', ')}`,
      ].filter(Boolean).join('; ');
    }
    return Object.keys(after ?? {}).map((key) => FIELDS[key]).filter(Boolean).join(', ') || undefined;
  }
  return [textOf(after?.functietitel), organisatie].filter(Boolean).join(', ') || undefined;
}

export function changeText(change: SyncChange): string {
  const detail = changeDetail(change);
  return `${formatDateShort(change.created_at)} · ${ACTIONS[change.action] ?? 'Bijgewerkt'}${detail ? `: ${detail}` : ''}`;
}
