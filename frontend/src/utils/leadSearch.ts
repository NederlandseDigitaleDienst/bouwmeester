import type { Lead } from '@/types';
import { richTextToPlain } from '@/utils/richtext';

/**
 * Does a lead match what someone typed? One rule for every leads view, on the
 * text as it reads on screen: the stored description also holds markdown and
 * the ids of people it mentions.
 */
export function leadMatchesSearch(lead: Lead, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [
    lead.title,
    lead.organization,
    lead.organisatie_eenheid?.naam,
    richTextToPlain(lead.description),
    lead.assignee?.naam,
    lead.brought_by?.naam,
    ...lead.tags,
  ].some((text) => (text ?? '').toLowerCase().includes(q));
}
