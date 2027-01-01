import { useEffect, useRef, type RefObject } from 'react';

/** Long enough to skip the rows a pointer only passes over. */
const HOVER_MS = 60;

/**
 * Calls `prepare` when someone is about to use an element: the pointer rests on
 * it, a finger lands on it, or the focus gets there. That is a tenth of a second
 * or more before the click, time in which the answer of the server can come in.
 */
export function useIntent(ref: RefObject<HTMLElement | null>, prepare: () => void) {
  const latest = useRef(prepare);
  useEffect(() => {
    latest.current = prepare;
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer: number | undefined;
    const stop = () => window.clearTimeout(timer);
    const now = () => {
      stop();
      latest.current();
    };
    const soon = () => {
      stop();
      timer = window.setTimeout(now, HOVER_MS);
    };
    el.addEventListener('pointerenter', soon);
    el.addEventListener('pointerleave', stop);
    el.addEventListener('pointerdown', now);
    el.addEventListener('focusin', now);
    return () => {
      stop();
      el.removeEventListener('pointerenter', soon);
      el.removeEventListener('pointerleave', stop);
      el.removeEventListener('pointerdown', now);
      el.removeEventListener('focusin', now);
    };
  }, [ref]);
}
