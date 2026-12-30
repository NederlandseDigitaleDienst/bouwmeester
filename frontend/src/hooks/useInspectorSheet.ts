import { useEffect, type RefObject } from 'react';

/** What nldd-navigation-split-view offers for its inspector pane. */
type InspectorHost = HTMLElement & {
  showInspectorSheet?: () => Promise<void>;
  /** Set by the split view while the inspector does not fit beside the page. */
  inspectorAutoHidden?: boolean;
};

/**
 * Opens the inspector as a sheet where it does not fit beside the page.
 *
 * There the split view keeps the inspector hidden until someone asks for the
 * sheet. Which width that is, is up to the split view, and it can change while
 * the inspector is open (a rotated tablet), so this follows its attribute
 * rather than a breakpoint of our own.
 */
export function useInspectorSheet(
  splitViewRef: RefObject<HTMLElement | null>,
  open: boolean,
  setOpen: (open: boolean) => void,
) {
  useEffect(() => {
    const el = splitViewRef.current as InspectorHost | null;
    if (!el || !open) return;
    let dialog: HTMLDialogElement | null = null;
    let stopped = false;

    // The split view dispatches nothing when the sheet closes, so listen to the
    // dialog. Closed by the user: the button has to come back. Closed because
    // the inspector fits beside the page again: it stays open there.
    const onClose = () => {
      if (el.inspectorAutoHidden) setOpen(false);
    };
    const showIfHidden = async () => {
      if (!el.inspectorAutoHidden) return;
      await el.showInspectorSheet?.();
      dialog?.removeEventListener('close', onClose);
      if (stopped) return;
      dialog = el.shadowRoot?.querySelector<HTMLDialogElement>('dialog[open]') ?? null;
      dialog?.addEventListener('close', onClose);
    };

    const observer = new MutationObserver(() => void showIfHidden());
    observer.observe(el, { attributeFilter: ['inspector-auto-hidden'] });
    void showIfHidden();
    return () => {
      stopped = true;
      observer.disconnect();
      dialog?.removeEventListener('close', onClose);
    };
  }, [splitViewRef, open, setOpen]);
}
