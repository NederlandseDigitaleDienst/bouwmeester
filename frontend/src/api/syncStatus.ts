import { apiGet, apiPost } from './client';

/** What the screen says about a source; the server decides. */
export type SyncState = 'running' | 'queued' | 'held' | 'failed' | 'overdue' | 'ok' | 'never';

export interface SyncRun {
  id: string;
  status: 'requested' | 'running' | 'ok' | 'held' | 'failed' | 'aborted';
  forced: boolean;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  size: number | null;
  added: number;
  changed: number;
  ended: number;
  warnings: string[];
  notes: string[];
  message: string | null;
}

export interface SyncSource {
  bron: string;
  naam: string;
  gebruik: string;
  every_hours: number | null;
  state: SyncState;
  in_use: number;
  in_use_label: string;
  last_run: SyncRun | null;
  last_good_at: string | null;
  last_change_at: string | null;
  next_run_at: string | null;
}

export interface SyncStatus {
  sources: SyncSource[];
  open_reconciliations: number;
  open_vertrek: number;
}

export interface SyncChange {
  id: string;
  run_id: string;
  action: string;
  onderwerp: string | null;
  organisatie: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  note: string | null;
  created_at: string;
}

const BASE = '/api/admin/sync';

export const getSyncStatus = () => apiGet<SyncStatus>(`${BASE}/status`);
export const getSyncRuns = (bron: string) => apiGet<SyncRun[]>(`${BASE}/${bron}/runs`);
export const getSyncChanges = (bron: string) => apiGet<SyncChange[]>(`${BASE}/${bron}/changes`);

/** Put a source in the queue. `forced`: also process what was held before. */
export const requestSync = (bron: string, forced = false) =>
  apiPost(`${BASE}/${bron}${forced ? '?forced=true' : ''}`, {});
export const requestAllSyncs = () => apiPost(`${BASE}/all`, {});
