import type { QueryClient, QueryKey } from '@tanstack/react-query';

/** A change to one row, to show before the server has confirmed it. */
export interface OptimisticChange {
  id: string;
  /** Only fields the row already has are shown; the rest waits for the server. */
  fields: object;
  /** Where the row can be: every query under these keys. */
  within: readonly QueryKey[];
}

/**
 * `value` with the change in every row with this id, however deep: a task is in
 * a plain list, under its issue in the backlog and as a subtask. What did not
 * change stays the same object, so React leaves those rows alone.
 */
export function withChange<T>(value: T, id: string, fields: object): T {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const result = withChange(item, id, fields);
      if (result !== item) changed = true;
      return result;
    });
    return changed ? (next as T) : value;
  }
  if (!value || typeof value !== 'object') return value;
  const row = value as Record<string, unknown>;
  if (row.id === id) {
    const known = Object.entries(fields).filter(([key, v]) => v !== undefined && key in row);
    return known.length ? { ...value, ...Object.fromEntries(known) } : value;
  }
  let next: Record<string, unknown> | null = null;
  for (const key in row) {
    const child = row[key];
    if (!child || typeof child !== 'object') continue;
    const result = withChange(child, id, fields);
    if (result !== child) (next ??= { ...row })[key] = result;
  }
  return (next as T | null) ?? value;
}

interface Running {
  count: number;
  keys: QueryKey[];
}
const running = new WeakMap<QueryClient, Running>();

/**
 * Show the change now. `undo` puts back what was there; `settle` has to be
 * called once the server answered, with what to fetch again. That happens after
 * the last change that is under way: an answer from before that one would put
 * the old value back on screen for a moment.
 */
export async function applyOptimistic(client: QueryClient, { id, fields, within }: OptimisticChange) {
  const state = running.get(client) ?? { count: 0, keys: [] };
  running.set(client, state);
  state.count += 1;
  await Promise.all(within.map((queryKey) => client.cancelQueries({ queryKey })));

  const before: [QueryKey, unknown][] = [];
  for (const queryKey of within) {
    for (const [key, data] of client.getQueriesData({ queryKey })) {
      const next = withChange(data, id, fields);
      if (next === data) continue;
      before.push([key, data]);
      client.setQueryData(key, next);
    }
  }
  return {
    // Not when it was wiped in between: that happens when someone logs out.
    undo: () =>
      before.forEach(([queryKey, data]) => {
        if (client.getQueryState(queryKey)?.data !== undefined) client.setQueryData(queryKey, data);
      }),
    settle: (keys: readonly QueryKey[]) => {
      // What was cancelled above has to come anyway.
      state.keys.push(...keys, ...within);
      state.count -= 1;
      if (state.count > 0) return;
      const unique = new Map(state.keys.splice(0).map((key) => [JSON.stringify(key), key]));
      unique.forEach((queryKey) => void client.invalidateQueries({ queryKey }));
    },
  };
}
