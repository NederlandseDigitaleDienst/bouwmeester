import type { QueryClient, QueryKey } from '@tanstack/react-query';

/**
 * A row out of the lists that are already here, to show while its detail is on
 * its way. Only for a detail with the same fields as a row of the list.
 */
export function findInLists<T extends { id: string }>(client: QueryClient, lists: QueryKey, id: string | null | undefined): T | undefined {
  if (!id) return undefined;
  for (const [, rows] of client.getQueriesData<unknown>({ queryKey: lists })) {
    const row = Array.isArray(rows) ? (rows as T[]).find((item) => item.id === id) : undefined;
    if (row) return row;
  }
  return undefined;
}
