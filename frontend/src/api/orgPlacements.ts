import { apiGet, apiPatch, apiPost } from './client';

export interface OrgPlacementRequest {
  id: string;
  person_id: string;
  person_naam: string;
  organisatie_eenheid_id: string;
  eenheid_naam: string;
  dienstverband: string;
  werkgever_naam?: string | null;
  status: 'pending' | 'approved' | 'denied';
  requested_at: string;
  decided_at: string | null;
  decided_by: string | null;
}

export interface UpdatePlacementRequest {
  organisatie_eenheid_id: string;
}

export function updatePlacement(id: string, data: UpdatePlacementRequest) {
  return apiPatch<OrgPlacementRequest>(`/api/org-placements/${id}`, data);
}

export function getPendingPlacements() {
  return apiGet<OrgPlacementRequest[]>('/api/org-placements/pending');
}

export function approvePlacement(id: string) {
  return apiPost<OrgPlacementRequest>(`/api/org-placements/${id}/approve`);
}

export function denyPlacement(id: string) {
  return apiPost<OrgPlacementRequest>(`/api/org-placements/${id}/deny`);
}
