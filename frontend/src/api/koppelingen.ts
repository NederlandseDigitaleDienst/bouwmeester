import { apiGet } from './client';
import type { NodeType } from '@/types';

/** What hangs on a person, an eenheid or a node; mirrors `schema/koppeling.py`. */
export interface Koppeling {
  soort: 'initiatief' | 'lead' | 'casus' | 'vraag' | 'opdracht' | 'node';
  id: string;
  titel: string;
  rollen: string[];
  afgesloten: boolean;
  initiatief_id: string | null;
  begrotingsjaar: number | null;
  node_type: NodeType | null;
}

export type KoppelingenVan = 'people' | 'organisatie' | 'nodes';

export async function getKoppelingen(van: KoppelingenVan, id: string): Promise<Koppeling[]> {
  return apiGet<Koppeling[]>(`/api/${van}/${id}/koppelingen`);
}
