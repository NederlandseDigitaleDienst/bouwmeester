import { apiGet, apiPost, apiPut, apiPatch } from './client';
import type { ParlementairItem, SuggestedEdge, ParlementairItemFilters, ReprocessResult, CompleteReviewData } from '@/types';

/** How many items one request asks for. */
export const ITEMS_PER_PAGE = 50;

/** One page of kamerstukken, starting after `skip` items. */
export async function getParlementairItems(
  { types, ...filters }: ParlementairItemFilters = {},
  skip = 0,
): Promise<ParlementairItem[]> {
  const query = new URLSearchParams((types ?? []).map((type) => ['type', type]));
  return apiGet<ParlementairItem[]>(`/api/parlementair/imports?${query}`, { ...filters, skip, limit: ITEMS_PER_PAGE });
}

export async function getParlementairItem(id: string): Promise<ParlementairItem> {
  return apiGet<ParlementairItem>(`/api/parlementair/imports/${id}`);
}

export async function triggerParlementairImport(): Promise<{ message: string; imported: number }> {
  return apiPost('/api/parlementair/imports/trigger');
}

export async function reprocessParlementairItems(itemType = 'toezegging'): Promise<ReprocessResult> {
  return apiPost(`/api/parlementair/imports/reprocess?item_type=${encodeURIComponent(itemType)}`);
}

/** On someone's name; that makes it a task of theirs. */
export async function pickUpParlementairItem(id: string, personId: string): Promise<ParlementairItem> {
  return apiPut<ParlementairItem>(`/api/parlementair/imports/${id}/oppakken`, { person_id: personId });
}

export async function rejectParlementairItem(id: string): Promise<ParlementairItem> {
  return apiPut<ParlementairItem>(`/api/parlementair/imports/${id}/reject`);
}

export async function reopenParlementairItem(id: string): Promise<ParlementairItem> {
  return apiPut<ParlementairItem>(`/api/parlementair/imports/${id}/reopen`);
}

export async function completeParlementairReview(id: string, data: CompleteReviewData): Promise<ParlementairItem> {
  return apiPost<ParlementairItem>(`/api/parlementair/imports/${id}/complete`, data);
}

export async function updateSuggestedEdge(id: string, data: { edge_type_id: string }): Promise<SuggestedEdge> {
  return apiPatch<SuggestedEdge>(`/api/parlementair/edges/${id}`, data);
}

export async function approveSuggestedEdge(id: string): Promise<SuggestedEdge> {
  return apiPut<SuggestedEdge>(`/api/parlementair/edges/${id}/approve`);
}

export async function rejectSuggestedEdge(id: string): Promise<SuggestedEdge> {
  return apiPut<SuggestedEdge>(`/api/parlementair/edges/${id}/reject`);
}

export async function resetSuggestedEdge(id: string): Promise<SuggestedEdge> {
  return apiPut<SuggestedEdge>(`/api/parlementair/edges/${id}/reset`);
}
