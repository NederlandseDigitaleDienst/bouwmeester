import { useEffect, useLayoutEffect, useRef } from 'react';
import { NlddButton } from '@/components/nldd/NlddButton';

/** How far below the screen the end of a list may be before more rows are added. */
const AHEAD = '800px';

/** The end of a long list: how much of it is on screen, and a button for more. */
export function MeerTonen({
  zichtbaar,
  totaal,
  wat,
  loading,
  auto = false,
  onMeer,
}: {
  zichtbaar: number;
  /** Absent when the server only knows that there is more. */
  totaal?: number;
  /** What the list holds, in the plural. */
  wat: string;
  loading?: boolean;
  /** Adds the next part by itself, before the end of the list is on screen. */
  auto?: boolean;
  onMeer: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const more = useRef(onMeer);
  useLayoutEffect(() => {
    more.current = onMeer;
  });
  useEffect(() => {
    if (!auto || !ref.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      more.current();
      return;
    }
    // The page and a column of a board scroll in an element of their own, which
    // rootMargin does not look past and scrollMargin does.
    const margins = { rootMargin: AHEAD, scrollMargin: AHEAD } as IntersectionObserverInit;
    const observer = new IntersectionObserver((seen) => {
      if (seen.some((entry) => entry.isIntersecting)) more.current();
    }, margins);
    observer.observe(ref.current);
    return () => observer.disconnect();
    // Again after every part: the end can still be near.
  }, [auto, zichtbaar]);

  return (
    <nldd-container ref={ref} gap="8" horizontal-alignment="center">
      <nldd-text size="xs" color="secondary">
        <p>{totaal === undefined ? `De eerste ${zichtbaar} ${wat}` : `${zichtbaar} van ${totaal} ${wat}`}</p>
      </nldd-text>
      <NlddButton
        variant="secondary"
        size="sm"
        text="Meer tonen"
        accessibleLabel={`Meer ${wat} tonen`}
        loading={loading}
        disabled={loading}
        onClick={onMeer}
      />
    </nldd-container>
  );
}
