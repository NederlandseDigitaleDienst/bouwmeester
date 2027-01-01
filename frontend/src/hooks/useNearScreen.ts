import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/** How far below the screen something may be before it counts as near. */
const AHEAD = '800px';

/** Calls `onNear` when an element comes near the screen; again after `again` changes. */
export function useNearScreen(ref: RefObject<HTMLElement | null>, onNear: () => void, enabled = true, again?: unknown) {
  const latest = useRef(onNear);
  useLayoutEffect(() => {
    latest.current = onNear;
  });
  useEffect(() => {
    if (!enabled || !ref.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      latest.current();
      return;
    }
    // The page and a column of a board scroll in an element of their own, which
    // rootMargin does not look past and scrollMargin does.
    const margins = { rootMargin: AHEAD, scrollMargin: AHEAD } as IntersectionObserverInit;
    const observer = new IntersectionObserver((seen) => {
      if (seen.some((entry) => entry.isIntersecting)) latest.current();
    }, margins);
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, enabled, again]);
}
