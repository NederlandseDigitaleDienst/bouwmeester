import { useEffect, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

/** From this many options on, a closed field keeps them out of the page. */
const MANY_OPTIONS = 50;

/** What someone does first with a field, whichever way they reach it. */
const FIRST_TOUCH = ['pointerdown', 'focusin', 'click', 'input'] as const;

/**
 * Whether a field still waits with its options. Every option is an element, and
 * a page with a field per row and a few hundred people to choose from had more
 * than ten thousand of them, all hidden. So a long list is not there until
 * someone touches the field. In the capture phase and at once: the field reads
 * its options in the same event.
 */
export function useOptionsOnTouch(ref: RefObject<HTMLElement | null>, count: number, enabled = true): boolean {
  const [touched, setTouched] = useState(false);
  const waiting = enabled && !touched && count > MANY_OPTIONS;
  useEffect(() => {
    const el = ref.current;
    if (!waiting || !el) return;
    const touch = () => flushSync(() => setTouched(true));
    FIRST_TOUCH.forEach((type) => el.addEventListener(type, touch, { capture: true, once: true }));
    return () => FIRST_TOUCH.forEach((type) => el.removeEventListener(type, touch, { capture: true }));
  }, [waiting, ref]);
  return waiting;
}
