import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { idOf } from '@/components/common/vorigVenster';
import { askBeforeLeaving } from '@/utils/leaving';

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
 * The word in the address for the window on top, on every page. A person has a
 * word of its own: `person` and `persoon` belong to pages that show one.
 */
export const DETAIL_KEYS = {
  taak: 'task',
  onderwerp: 'onderwerp',
  opdracht: 'opdracht',
  lead: 'lead',
  persoon: 'persoonskaart',
  samenwerkingsverband: 'verband',
} as const;
type DetailKey = (typeof DETAIL_KEYS)[keyof typeof DETAIL_KEYS];

/** The address of this page with this window on top, or with none. */
function withDetail(search: string, key?: DetailKey, id?: string): string {
  const params = new URLSearchParams(search);
  for (const other of Object.values(DETAIL_KEYS)) params.delete(other);
  if (key && id) params.set(key, id);
  return params.toString();
}

/** `/leads?lead=` goes on to the initiatief of the lead, which opens it. */
const ONLY_PASSING_THROUGH = ['/leads'];

/**
 * The open details of one kind (a task, a node, an opdracht, a lead).
 *
 * Opening adds a history entry that names the detail in the address, so it
 * survives a reload and can be shared, and the back button closes it, or goes
 * back to the one before it, and does not leave the page. On Android that is
 * the button people go back with everywhere.
 *
 * `fromAddress` makes the item from the id in the address.
 */
export function useDetailStack<T>(key: DetailKey, fromAddress: (id: string, state: unknown) => T) {
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const [stack, setStack] = useState<DetailEntry<T>[]>([]);

  // Refs, so `open` and `close` stay the same functions while the page changes.
  const now = useRef({ location, navigate, stack, fromAddress });
  useEffect(() => {
    now.current = { location, navigate, stack, fromAddress };
  });

  const show = useCallback((item: T) => {
    const { location: at, navigate: go } = now.current;
    const depth = Math.max(detailDepth(at.state), currentDepth()) + 1;
    go(
      { pathname: at.pathname, search: withDetail(at.search, key, idOf(item)), hash: at.hash },
      { state: { ...(at.state as object | null), detailDepth: depth, closeDetails: undefined } },
    );
    setStack((prev) => [...prev, { item, depth, path: at.pathname }]);
  }, [key]);

  /** One of the same kind takes the place of the one that is open, with what was typed there. */
  const open = useCallback((item: T) => {
    const top = now.current.stack.at(-1);
    if (top && idOf(top.item) !== idOf(item)) askBeforeLeaving(() => show(item), idOf(top.item));
    else show(item);
  }, [show]);

  /** Nothing is open at this entry: its address no longer says so. */
  const clearAddress = useCallback(() => {
    const { location: at, navigate: go } = now.current;
    go({ pathname: at.pathname, search: withDetail(at.search), hash: at.hash }, { replace: true, state: at.state });
  }, []);

  const close = useCallback(() => {
    const top = now.current.stack.at(-1);
    if (!top) return;
    now.current.stack = [];
    setStack([]);
    // Afterwards, because what closes a detail often goes on to another page.
    // Then that page is the current entry and there is nothing to go back from.
    setTimeout(() => {
      if (currentDepth() !== top.depth || window.location.pathname !== top.path) return;
      if (top.depth > 0) now.current.navigate(-1);
      // It came with a link: there is no list to go back to.
      else clearAddress();
    });
  }, [clearAddress]);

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

  // The address names a detail that is not open: after a reload, by a link, or
  // on the way back to a page that was left with it. One that was closed here
  // on purpose stays closed, and leaves the address.
  const { search } = location;
  const id = ONLY_PASSING_THROUGH.includes(pathname) ? null : new URLSearchParams(search).get(key);
  const seen = useRef(new Set<string>());
  const handled = useRef<{ key: string; path: string } | null>(null);
  useEffect(() => {
    const before = handled.current;
    if (before?.key === location.key && before.path === pathname) return;
    handled.current = { key: location.key, path: pathname };
    // Left open for another page, not closed: going back finds it again.
    if (closeAll || (before && before.path !== pathname)) seen.current.clear();
    if (!id) return;
    const isNew = !seen.current.has(id);
    seen.current.add(id);
    if (now.current.stack.some((e) => e.path === pathname && idOf(e.item) === id)) return;
    if (isNew || navigationType !== 'POP') setStack([{ item: now.current.fromAddress(id, location.state), depth, path: pathname }]);
    else if (depth === 0) clearAddress();
    // Once per entry someone arrives at.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, pathname]);

  return { top: stack.at(-1) ?? null, stack, open, back, close };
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
  const now = useRef(entries);
  useEffect(() => {
    now.current = entries;
  });

  useEffect(() => {
    // The deepest detail or form still open here, the search a detail was opened
    // from, or 0: the page itself.
    const openDepth = () => Math.max(
      searchDepth(location.state) ?? 0,
      ...[...now.current, ...openForms].filter((e) => e.path === location.pathname && e.depth <= depth).map((e) => e.depth),
    );
    if (navigationType !== 'POP') return;
    // Afterwards: what the address names may still be opening.
    const timer = setTimeout(() => {
      const target = openDepth();
      if (target !== depth && currentDepth() === depth) navigate(target - depth);
    });
    return () => clearTimeout(timer);
    // Once per entry someone arrives at. Closing a detail does its own step back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
}
