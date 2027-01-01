import type { WorkerHeartbeat } from '@/hooks/useAdmin';

const LOOP_LABELS: Record<string, string> = {
  parlementair: 'Kamerstukken uit de Tweede en Eerste Kamer',
  tkconv: 'Nieuwe Kamerstukken van tkconv',
  bekendmakingen: 'Officiële bekendmakingen',
  nieuws: 'Nieuws uit de vakpers',
  debat_tijdlijn: 'Debatten: tijdlijn',
  debat_vragen: 'Debatten: vragen herkennen',
  debat_aankondiging: 'Debatten: aankondigingen',
  debat_stemmingen: 'Debatten: stemmingen',
  debat_cleanup: 'Debatten: opruimen',
  casus_kanaal: 'Mattermost: voortgang van casussen',
  weekbericht: 'Mattermost: weekbericht over leads',
  mattermost_websocket: 'Mattermost: meelezen en koppelen',
  opdracht_task: 'Taken bij opdrachten: deadlines en budget',
  fcc_sync: 'Opdrachten uit FCC',
  mattermost_retry: 'Mattermost: alsnog lezen na een storing',
  syncs: 'Gegevens van buiten: organisaties, Kamerleden, kabinet',
  worker_singleton: 'Bewaking dat niets dubbel gebeurt',
};


export const workerName = (worker: WorkerHeartbeat) => LOOP_LABELS[worker.loop_name] ?? worker.loop_name;

/** Something that should run and does not, or not well. Switched off on purpose is fine. */
export const falters = (worker: WorkerHeartbeat) => worker.health === 'down' || worker.health === 'stale';

function formatAge(seconds: number): string {
  if (seconds < 90) return 'net';
  if (seconds < 3600) return `${Math.round(seconds / 60)} minuten geleden`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} uur geleden`;
  const days = Math.round(seconds / 86400);
  return days === 1 ? '1 dag geleden' : `${days} dagen geleden`;
}

/** When it last reported. What went wrong only where something is wrong: the rest is for the log. */
export function workerText(worker: WorkerHeartbeat): string {
  if (worker.seconds_since_last_tick === null) return 'Nog nooit gestart';
  const age = formatAge(worker.seconds_since_last_tick);
  // This one reports once, when it starts.
  const when = worker.one_shot ? `Gestart: ${age}` : `Laatst gemeld: ${age}`;
  return falters(worker) && worker.detail ? `${when}. ${worker.detail}` : when;
}
