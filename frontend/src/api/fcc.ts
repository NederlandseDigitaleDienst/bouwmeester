import { apiGet, apiPost, apiPut } from './client';
import type {
  FccAansluiting,
  FccBegrotingsjaar,
  Opdracht,
  FccSchemaResponse,
  FccSyncTriggerResponse,
} from '@/types';

export async function triggerFccSync(): Promise<FccSyncTriggerResponse> {
  return apiPost<FccSyncTriggerResponse>('/api/fcc/sync/trigger');
}

export async function getFccSchema(): Promise<FccSchemaResponse> {
  return apiGet<FccSchemaResponse>('/api/fcc/schema');
}

export async function getLastFccSync(): Promise<{ last_synced_at: string | null }> {
  return apiGet<{ last_synced_at: string | null }>('/api/fcc/sync/last');
}

export async function getFccBegrotingsjaar(): Promise<FccBegrotingsjaar> {
  return apiGet<FccBegrotingsjaar>('/api/fcc/begrotingsjaar');
}

export async function confirmFccBegrotingsjaar(begrotingsjaar: number): Promise<FccSyncTriggerResponse> {
  return apiPut<FccSyncTriggerResponse>('/api/fcc/begrotingsjaar', { begrotingsjaar });
}

export async function getFccAansluiting(): Promise<FccAansluiting> {
  return apiGet<FccAansluiting>('/api/fcc/aansluiting');
}

export async function resolveFccConflict(id: string, resolution: 'use_ours' | 'use_theirs'): Promise<Opdracht> {
  return apiPost<Opdracht>(`/api/fcc/conflicts/${id}/resolve`, { resolution });
}
