import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';

/** How many detail windows deep a history entry is. */
interface DetailState {
  detailDepth?: number;
  /** Set by `useGaNaar`: this is a page to look at, so what lies over it closes. */
  closeDetails?: boolean;
  /** The depth at which the search window stands, see `useSearchWindow`. */
  searchDepth?: number;
}

export const detailDepth = (state: unknown) => (state as DetailState | null)?.detailDepth ?? 0;

export const searchDepth = (state: unknown) => (state as DetailState | null)?.searchDepth;

/** The depth of the entry the browser is at now, also before React has rendered it. */
export const currentDepth = () => detailDepth((window.history.state as { usr?: unknown } | null)?.usr);

/** The history entries of the forms that are open now, see `FormStep`. */
export const openForms = new Set<{ depth: number; path: string }>();

/** One open detail, with the history entry that belongs to it. */
export interface DetailEntry<T> {
  item: T;
  depth: number;
  path: string;
}

/**
 * The open details of one kind (a task, a node, an opdracht, a lead).
 *
 * Opening adds a history entry with the same address, so the back button
 * closes the detail, or goes back to the one before it, and does not leave
 * the page. On Android that is the button people go back with everywhere.
 */
export function useDetailStack<T>() {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const [stack, setStack] = useState<DetailEntry<T>[]>([]);

  // Refs, so `open` and `close` stay the same functions while the page changes.
  const now = useRef({ location, navigate, stack });
  useEffect(() => {
    now.current = { location, navigate, stack };
  });

  const open = useCallback((item: T) => {
    const { location: at, navigate: go } = now.current;
    const depth = Math.max(detailDepth(at.state), currentDepth()) + 1;
    go(
      { pathname: at.pathname, search: at.search, hash: at.hash },
      { state: { ...(at.state as object | null), detailDepth: depth, closeDetails: undefined } },
    );
    setStack((prev) => [...prev, { item, depth, path: at.pathname }]);
  }, []);

  /** Show a detail that came with the navigation itself: there is no list to go back to. */
  const arriveWith = useCallback((item: T) => {
    setStack([{ item, depth: 0, path: now.current.location.pathname }]);
  }, []);

  const close = useCallback(() => {
    const top = now.current.stack.at(-1);
    if (!top) return;
    now.current.stack = [];
    setStack([]);
    // Afterwards, because what closes a detail often goes on to another page.
    // Then that page is the current entry and there is nothing to go back from.
    setTimeout(() => {
      if (top.depth > 0 && currentDepth() === top.depth && window.location.pathname === top.path) {
        now.current.navigate(-1);
      }
    });
  }, []);

  /** One step back: to the detail this one was opened from, or out of the last one. */
  const back = useCallback(() => {
    const top = now.current.stack.at(-1);
    if (top && top.depth > 0 && currentDepth() === top.depth) now.current.navigate(-1);
    else close();
  }, [close]);

  // Another page closes everything. Going back closes what was opened later.
  const { pathname } = location;
  const depth = detailDepth(location.state);
  const closeAll = !!(location.state as DetailState | null)?.closeDetails;
  useEffect(() => {
    setStack((prev) => {
      const next = prev.filter((e) => !closeAll && e.path === pathname && (navigationType !== 'POP' || e.depth <= depth));
      return next.length === prev.length ? prev : next;
    });
  }, [pathname, depth, closeAll, navigationType, location.key]);

  return { top: stack.at(-1) ?? null, stack, open, arriveWith, back, close };
}

/**
 * Steps over a history entry whose detail is not open any more: after closing
 * several at once, after a visit to another page, or after a reload. Without
 * this the back button would seem to do nothing there.
 */
export function useSkipClosedDetails(entries: DetailEntry<unknown>[]) {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const depth = detailDepth(location.state);

  useEffect(() => {
    // The deepest detail or form still open here, the search a detail was opened
    // from, or 0: the page itself.
    const openDepth = Math.max(
      searchDepth(location.state) ?? 0,
      ...[...entries, ...openForms].filter((e) => e.path === location.pathname && e.depth <= depth).map((e) => e.depth),
    );
    if (navigationType !== 'POP' || openDepth === depth) return;
    const timer = setTimeout(() => {
      if (currentDepth() === depth) navigate(openDepth - depth);
    });
    return () => clearTimeout(timer);
    // Once per entry someone arrives at. Closing a detail does its own step back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
}
