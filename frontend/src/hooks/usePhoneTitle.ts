import { useEffect } from 'react';
import { useUIStore } from '@/store/ui';

/**
 * Lets a page name the title bar on a phone, for a detail that is not in the
 * path (`/admin?tab=eenheden` shows "Eenheden", with a way back to "Beheer").
 * Leave `title` undefined to keep the title the path gives. Wider than a
 * phone it changes nothing.
 */
export function usePhoneTitle(title: string | undefined, backText?: string, backHref?: string): void {
  const setPhoneTitle = useUIStore((s) => s.setPhoneTitle);
  useEffect(() => {
    if (!title) return;
    setPhoneTitle({ title, back: backText && backHref ? { text: backText, href: backHref } : null });
    return () => setPhoneTitle(null);
  }, [title, backText, backHref, setPhoneTitle]);
}
