import { useCallback, useEffect, useState } from 'react';

type Missing<K extends string> = Record<K, string | false | null | undefined>;

/** Focus the first field marked invalid, in the window or page that was submitted last. */
function focusFirstInvalid() {
  const invalid = [...document.querySelectorAll<HTMLElement>('[invalid]')];
  // A window opened over a page comes later in the document than that page.
  const page = invalid.at(-1)?.closest('nldd-page');
  const first = invalid.find((el) => el.closest('nldd-page') === page);
  first?.scrollIntoView?.({ block: 'center' });
  first?.focus();
}

/**
 * What is missing in a form, said after the attempt instead of before it.
 *
 * The design system avoids a disabled button: it hides why it cannot be
 * pressed. So the button always works, and `check()` in its handler answers
 * whether the form can go. If not, `errors` names what is missing per field
 * (for the `error` prop) and the first of those fields gets the focus. An
 * error goes away as soon as its field is right.
 *
 * Write a message as the requirement, not as an order: "Een titel moet
 * ingevuld zijn."
 *
 * `open` is for a form that stays mounted while its window is closed: the
 * next time it starts without errors.
 */
export function useFormCheck<K extends string>(missing: Missing<K>, open = true) {
  const [attempted, setAttempted] = useState(false);
  // Counts failed attempts, so that every one of them moves the focus.
  const [failures, setFailures] = useState(0);
  if (attempted && !open) setAttempted(false);

  useEffect(() => {
    if (!failures) return;
    // A frame later: the elements reflect `invalid` in an update of their own.
    const frame = requestAnimationFrame(focusFirstInvalid);
    return () => cancelAnimationFrame(frame);
  }, [failures]);

  const ok = !Object.values(missing).some(Boolean);
  const check = useCallback(() => {
    setAttempted(!ok);
    if (!ok) setFailures((n) => n + 1);
    return ok;
  }, [ok]);

  const errors: Partial<Record<K, string>> = {};
  if (attempted) {
    for (const key of Object.keys(missing) as K[]) {
      const message: string | false | null | undefined = missing[key];
      if (message) errors[key] = message;
    }
  }
  return { errors, check };
}
