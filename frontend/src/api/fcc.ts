import { apiGet, apiPost, apiPut } from './client';
import type {
  FccAansluiting,
  FccBegrotingsjaar,
  FccLastSync,
  Opdracht,
  FccSyncTriggerResponse,
} from '@/types';

export async function triggerFccSync(): Promise<FccSyncTriggerResponse> {
  return apiPost<FccSyncTriggerResponse>('/api/fcc/sync/trigger');
}

export async function getLastFccSync(): Promise<FccLastSync> {
  return apiGet<FccLastSync>('/api/fcc/sync/last');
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
