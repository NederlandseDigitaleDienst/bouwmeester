import { useState, useEffect } from 'react';

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);

  useEffect(() => {
    const mql = window.matchMedia(query);
    const handler = (e: MediaQueryListEvent) => setMatches(e.matches);
    mql.addEventListener('change', handler);
    setMatches(mql.matches);
    return () => mql.removeEventListener('change', handler);
  }, [query]);

  return matches;
}

export function useIsMobile(): boolean {
  return useMediaQuery('(max-width: 767px)');
}

/** The design system's `sm` range: a phone. Wider, the desktop layout applies. */
export function useIsPhone(): boolean {
  return useMediaQuery('(max-width: 640px)');
}

/**
 * No room beside the menu for filters in a row. A `PageToolbar` is one line
 * then: the filters are in a sheet and the view is a menu.
 */
export function useIsCompact(): boolean {
  return useMediaQuery('(max-width: 1023px)');
}
