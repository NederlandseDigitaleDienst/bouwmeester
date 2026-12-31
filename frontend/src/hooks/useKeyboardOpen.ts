import { useEffect, useState } from 'react';

/** More than an address bar that slides in or out, less than any keyboard. */
const MIN_KEYBOARD_HEIGHT = 120;

/** Whether the focus is in something you type in, also inside a shadow root. */
function isTyping(): boolean {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el?.matches('input, textarea, [contenteditable]:not([contenteditable="false"])') ?? false;
}

/**
 * Whether the on-screen keyboard takes up part of the window.
 *
 * No browser says so. With `interactive-widget=resizes-content` in index.html
 * the window gets lower when the keyboard opens, so this compares it with the
 * tallest it has been at this width. Safari ignores that setting and keeps the
 * window as it is; there this stays false, and the keyboard covers the bottom.
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let width = window.innerWidth;
    let tallest = window.innerHeight;
    const onResize = () => {
      // Turned: the old height says nothing about the new one.
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        tallest = 0;
      }
      tallest = Math.max(tallest, window.innerHeight);
      setOpen(tallest - window.innerHeight > MIN_KEYBOARD_HEIGHT && isTyping());
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  return open;
}
