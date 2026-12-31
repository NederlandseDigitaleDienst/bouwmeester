/**
 * Binding helpers between React and the nldd-* custom elements.
 *
 * Three things React does not do for us, each of which fails silently rather
 * than loudly, which is why they live in one place instead of at every call site:
 *
 * 1. Custom events are not React events. React's synthetic system binds a fixed
 *    set of DOM events through a delegated listener on the root. Events the
 *    design system dispatches with `bubbles: false` never reach it —
 *    `nldd-sheet` dispatches `close` that way (verified in the package source:
 *    `dispatchEvent(new CustomEvent('close', { bubbles: false, composed: true }))`,
 *    while `open` uses `bubbles: true`). An `onClose` JSX prop therefore never
 *    fires. Always `addEventListener` on the element itself.
 *
 * 2. Values arrive in `event.detail`, not on `event.target.value`. Read
 *    defensively: the field components carry a native input underneath, but the
 *    composed ones (combo-box, token-field) do not.
 *
 * 3. Booleans must be `true | undefined`, never `false`. React writes
 *    `expanded={false}` as the attribute `expanded="false"`, and the element
 *    reads mere presence as true — so `false` turns the thing ON. Use `orUndef`.
 */
import { useEffect, useRef, type RefObject } from 'react';

/** An element that exposes the imperative overlay API (sheet, popover, modal). */
export interface NlddOverlayElement extends HTMLElement {
  show?: () => void;
  hide?: () => void;
  /** Lit's promise for the first render of the shadow root. */
  updateComplete?: Promise<boolean>;
}

/** A field element that mirrors its value as a property. */
export interface NlddValueElement extends HTMLElement {
  value?: string;
}

/**
 * React renders `false` as the string attribute "false", which a custom element
 * reads as present-and-true. Pass booleans through here.
 *
 *   <nldd-list-item current={orUndef(isActive)} />
 */
export function orUndef(value: boolean | undefined): true | undefined {
  return value ? true : undefined;
}

/** Pull a value out of an nldd event, falling back to the native input under it. */
export function eventValue(event: Event): string {
  const detail = (event as CustomEvent<{ value?: unknown }>).detail;
  if (detail && typeof detail === 'object' && 'value' in detail) {
    const v = detail.value;
    if (typeof v === 'string') return v;
    if (v != null) return String(v);
  }
  const target = event.target as { value?: unknown } | null;
  return typeof target?.value === 'string' ? target.value : '';
}

/**
 * Subscribe to an event on a custom element. Listens on the element itself, so
 * it works for non-bubbling events too.
 *
 * The handler is kept in a ref, so passing an inline arrow does not tear the
 * listener down and rebuild it on every render.
 *
 * The effect deliberately has no dependency list. A version keyed on `[ref]`
 * runs once, on mount, and when the element is rendered conditionally (behind a
 * loading state, a step, an `editing ?` branch) the ref is still null at that
 * moment. The ref object never changes, so the effect never runs again: the
 * listener is simply never attached, and the field ignores every keystroke
 * without an error. The same goes for an element that is unmounted and mounted
 * again, which leaves the listener on the old one. Assigning a ref does not
 * cause a render, so the only way to notice is to check after each commit; that
 * check is a comparison and only touches the DOM when the element changed.
 */
export function useNlddEvent<T extends HTMLElement = HTMLElement>(
  ref: RefObject<T | null>,
  type: string,
  handler: ((event: Event) => void) | undefined,
): void {
  const saved = useRef(handler);
  saved.current = handler;
  const attached = useRef<{ el: T; type: string; listener: (event: Event) => void } | null>(
    null,
  );
  const hasHandler = handler !== undefined;

  useEffect(() => {
    const el = hasHandler ? ref.current : null;
    const current = attached.current;
    if (current && current.el === el && current.type === type) return;
    if (current) current.el.removeEventListener(current.type, current.listener);
    attached.current = null;
    if (!el) return;
    const listener = (event: Event) => saved.current?.(event);
    el.addEventListener(type, listener);
    attached.current = { el, type, listener };
  });

  useEffect(
    () => () => {
      const current = attached.current;
      if (current) current.el.removeEventListener(current.type, current.listener);
      attached.current = null;
    },
    [],
  );
}

/**
 * Keep a controlled field's DOM property in step with React state.
 *
 * Custom element values live on the property, not the attribute, and writing it
 * unconditionally on every render would reset the caret mid-word. Only write
 * when the two have actually diverged (an external reset, a refetch), and only
 * after the value or the element changed. Like `useNlddEvent` this checks after
 * every commit, so a field that mounts later still gets the value.
 */
export function useNlddValue<T extends NlddValueElement>(
  ref: RefObject<T | null>,
  value: string | undefined,
): void {
  const last = useRef<{ el: T | null; value: string | undefined }>({ el: null, value: undefined });

  useEffect(() => {
    const el = ref.current;
    if (last.current.el === el && last.current.value === value) return;
    last.current = { el, value };
    if (el && value !== undefined && el.value !== value) {
      el.value = value;
    }
  });
}

/**
 * Drive a sheet, popover or modal from React state.
 *
 * Mounting and unmounting the element would skip its enter/exit animation and
 * throw away DOM state, so the element stays mounted and we mirror `open` onto
 * its imperative `show()` / `hide()`.
 *
 * The element also closes itself (Escape, click outside, its own dismiss
 * button) and then fires `close`. That has to travel back up to whatever owns
 * `open`, or React would re-open it on the next render. Calling `hide()` from
 * the close handler instead would give a hide -> close -> hide loop, so we only
 * report the close upward when React still believes the overlay is open.
 *
 * `show()` waits for the element's first render. A caller that mounts the
 * overlay only while it is open (`{isOpen && <Modal open … />}`) hands us
 * `open === true` on the very first render. React's effect then runs in the
 * same task as the mount, while Lit renders on a microtask: `show()` looks for
 * the `<dialog>` in its own shadow root, does not find it, and returns without
 * doing anything and without complaining. Since `open` never changes
 * afterwards, the effect never runs again, and the result is a window that
 * sits in the DOM fully rendered and never opens.
 *
 * So wait for `updateComplete` (the design system is Lit throughout) before
 * calling in. The element is already defined in the common case, so this costs
 * a microtask, and the cancel flag covers an overlay that closes or unmounts
 * inside that gap.
 */
export function useNlddOverlay<T extends NlddOverlayElement>(
  ref: RefObject<T | null>,
  open: boolean,
  onClose?: () => void,
): void {
  const openRef = useRef(open);
  openRef.current = open;
  const savedOnClose = useRef(onClose);
  savedOnClose.current = onClose;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;

    const apply = () => {
      if (cancelled) return;
      if (open) el.show?.();
      else el.hide?.();
    };

    // Hiding is safe straight away: an element that has not rendered yet has
    // nothing open to close. Only show() needs the shadow root to exist.
    if (open) {
      customElements.upgrade(el);
      if (el.updateComplete) void el.updateComplete.then(apply);
      else apply();
    } else {
      apply();
    }

    return () => {
      cancelled = true;
    };
  }, [ref, open]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const listener = () => {
      // Swallow the echo of our own hide(); only a close the element initiated
      // while React thought it was open needs to travel upward.
      if (openRef.current) savedOnClose.current?.();
    };
    el.addEventListener('close', listener);
    return () => el.removeEventListener('close', listener);
  }, [ref]);
}

/**
 * Zet de focus op een `nldd-card` met `button`. De kaart heeft in 0.37 geen
 * eigen `focus()`: op het element zelf doet die niets, de knop zit erin.
 */
export function focusKaart(kaart: HTMLElement | null | undefined): void {
  (kaart?.shadowRoot?.querySelector<HTMLElement>('.card__action') ?? kaart)?.focus();
}

/**
 * Houdt de focus op een kanbankaart die na een verplaatsing in een andere
 * kolom opnieuw wordt opgebouwd. React haalt de oude kaart weg zodra de nieuwe
 * gegevens er zijn, en de focus valt dan terug op de pagina: met Alt+pijl kun
 * je de kaart dan maar één stap verplaatsen.
 *
 * Roep de teruggegeven functie aan in de `move`-handler. `zoek` vindt de kaart
 * op het bord en `kolom` is de `value` van de kolom waar hij heen gaat.
 */
export function useFocusNaVerplaatsen(bord: RefObject<HTMLElement | null>) {
  const wacht = useRef<{ zoek: string; kolom: string } | null>(null);
  useEffect(() => {
    const doel = wacht.current;
    if (!doel) return;
    // Ging de focus intussen ergens anders heen, bijvoorbeeld naar een venster,
    // dan blijft hij daar.
    const actief = document.activeElement;
    if (actief && actief !== document.body && !bord.current?.contains(actief)) {
      wacht.current = null;
      return;
    }
    const kaart = bord.current?.querySelector<HTMLElement>(doel.zoek);
    if (!kaart || kaart.closest('nldd-kanban-column')?.getAttribute('value') !== doel.kolom) return;
    wacht.current = null;
    // Een frame later: de knop in de kaart bestaat pas na zijn eerste render.
    requestAnimationFrame(() => focusKaart(kaart));
  });
  return (item: HTMLElement, zoek: string, kolom: string) => {
    wacht.current = item.contains(document.activeElement) ? { zoek, kolom } : null;
  };
}
