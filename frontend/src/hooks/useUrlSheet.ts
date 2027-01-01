import { useCallback } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';

/** How many sheet steps this history entry is away from the list. */
interface SheetState {
  sheetDepth?: number;
  /** What the sheet showed one step earlier. */
  sheetFrom?: string | null;
}

/**
 * A detail sheet whose open state is in the URL, so the phone's back button
 * closes it (or goes back one step in it) instead of leaving the screen.
 */
export function useUrlSheet() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const depth = (location.state as SheetState | null)?.sheetDepth ?? 0;

  const go = useCallback(
    (patch: Record<string, string | null>, options: { replace?: boolean; depth: number; from?: string | null }) => {
      const next = new URLSearchParams(location.search);
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      navigate(
        { pathname: location.pathname, search: next.toString() },
        { replace: options.replace, state: { sheetDepth: options.depth, sheetFrom: options.from } satisfies SheetState },
      );
    },
    [navigate, location.pathname, location.search],
  );

  /** One step further: open the sheet, or go on inside it. */
  const push = useCallback((key: string, value: string) => go({ [key]: value }, { depth: depth + 1, from: params.get(key) }), [go, depth, params]);

  /** Close the sheet. Opened from a link there is no list to go back to, so then the keys go. */
  const close = useCallback(
    (...keys: string[]) => {
      if (depth > 0) navigate(-depth);
      else go(Object.fromEntries(keys.map((k) => [k, null])), { replace: true, depth: 0 });
    },
    [go, navigate, depth],
  );

  /** One step back inside the sheet. */
  const back = useCallback(
    (key: string) => {
      if (depth > 0) navigate(-1);
      else go({ [key]: null }, { replace: true, depth: 0 });
    },
    [go, navigate, depth],
  );

  /** Change a value without a history step, for a pane that stays beside the list. */
  const replace = useCallback(
    (patch: Record<string, string | null>) => go(patch, { replace: true, depth: 0 }),
    [go],
  );

  const from = (location.state as SheetState | null)?.sheetFrom ?? null;
  return { params, from, push, close, back, replace };
}
