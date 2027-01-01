import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { currentDepth, detailDepth, searchDepth } from '@/hooks/useDetailStack';

/** What a history entry with the search window open carries. */
interface SearchState {
  /** The depth (see `useDetailStack`) at which the search stands. */
  searchDepth?: number;
  /** A term that came with a link. */
  searchQuery?: string;
}

/** Not with a detail on top: that is one deeper. */
const isSearch = (state: unknown) => searchDepth(state) === detailDepth(state);

/** For a link to `/search?q=`: what to give the page under the window. */
export const arriveWithSearch = (searchQuery: string): SearchState => ({ searchDepth: 0, searchQuery });

/**
 * The search window is a history step, like a detail: the back button closes
 * it. And because the step stays, going back from a result opens the search
 * again with the same results.
 */
export function useSearchWindow() {
  const location = useLocation();
  const navigate = useNavigate();
  const { pathname, search, hash, state } = location;

  const open = useCallback(() => {
    if (isSearch(state)) return;
    const depth = Math.max(detailDepth(state), currentDepth()) + 1;
    navigate({ pathname, search, hash }, { state: { ...(state as object | null), detailDepth: depth, searchDepth: depth, searchQuery: undefined } });
  }, [navigate, pathname, search, hash, state]);

  const close = useCallback(() => {
    // The entry the browser is at now: a chosen result closes the window too,
    // and then there is nothing to go back from.
    const now = (window.history.state as { usr?: unknown } | null)?.usr;
    if (!isSearch(now)) return;
    if (detailDepth(now) > 0) navigate(-1);
    else navigate({ pathname, search, hash }, { replace: true });
  }, [navigate, pathname, search, hash]);

  return { isOpen: isSearch(state), query: (state as SearchState | null)?.searchQuery, open, close };
}
