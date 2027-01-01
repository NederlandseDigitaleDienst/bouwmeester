import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/hooks/queryKeys';

/**
 * A row holds both the id of its person or eenheid and their name. For a change
 * that is on screen before the server answers, the name comes from a list this
 * person already has. Not there: then the change waits for the server.
 */
function withName(client: QueryClient, idField: string, field: string, id: string | null | undefined, list: readonly unknown[]) {
  if (id === undefined) return {};
  if (!id) return { [idField]: null, [field]: null };
  const found = client.getQueryData<{ id: string }[]>(list);
  const row = Array.isArray(found) ? found.find((item) => item.id === id) : undefined;
  return row ? { [idField]: id, [field]: row } : {};
}

export const withAssignee = (client: QueryClient, id: string | null | undefined) =>
  withName(client, 'assignee_id', 'assignee', id, queryKeys.people.all);

export const withVerantwoordelijke = (client: QueryClient, id: string | null | undefined) =>
  withName(client, 'verantwoordelijke_id', 'verantwoordelijke', id, queryKeys.people.all);

export const withEenheid = (client: QueryClient, id: string | null | undefined) =>
  withName(client, 'organisatie_eenheid_id', 'organisatie_eenheid', id, queryKeys.organisatie.flat());
