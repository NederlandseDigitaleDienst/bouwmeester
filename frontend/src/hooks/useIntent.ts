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

/** The same for the parts of one element, such as the tabs of a bar: says which part it is. */
export function useIntentWithin(ref: RefObject<HTMLElement | null>, valueOf: (part: HTMLElement) => string | null | undefined, prepare?: (value: string) => void) {
  const latest = useRef({ valueOf, prepare });
  useEffect(() => {
    latest.current = { valueOf, prepare };
  });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer: number | undefined;
    const go = (event: Event, wait: number) => {
      window.clearTimeout(timer);
      const part = event.target instanceof HTMLElement ? latest.current.valueOf(event.target) : null;
      if (part) timer = window.setTimeout(() => latest.current.prepare?.(part), wait);
    };
    const soon = (event: Event) => go(event, HOVER_MS);
    const now = (event: Event) => go(event, 0);
    const stop = () => window.clearTimeout(timer);
    el.addEventListener('pointerover', soon);
    el.addEventListener('pointerleave', stop);
    el.addEventListener('pointerdown', now);
    return () => {
      stop();
      el.removeEventListener('pointerover', soon);
      el.removeEventListener('pointerleave', stop);
      el.removeEventListener('pointerdown', now);
    };
  }, [ref]);
}
