import { useEffect, useRef } from 'react';
import { useUIStore } from '@/store/ui';

/** Puts a page's add button in the title bar on a phone, in reach on every scroll position. */
export function usePhoneAction(text: string | undefined, onClick: () => void): void {
  const setPhoneAction = useUIStore((s) => s.setPhoneAction);
  const latest = useRef(onClick);
  useEffect(() => {
    latest.current = onClick;
  });
  useEffect(() => {
    if (!text) return;
    setPhoneAction({ text, onClick: () => latest.current() });
    return () => setPhoneAction(null);
  }, [text, setPhoneAction]);
}
