import { useEffect, useState } from 'react';
import { useOpenDing } from '@/hooks/useOpenDing';

/**
 * Whether the window a page keeps in its address may open now.
 *
 * The browser puts the window that opens last on top. After a reload or by a
 * link a detail can be open before the page has its own window ready, which
 * then has to come under it: it waits until the detail is gone. One that was
 * open first stays open.
 */
export function useUnderDetails(open: boolean): boolean {
  const { anyOpen } = useOpenDing();
  const [shown, setShown] = useState(false);
  const show = open && (shown || !anyOpen);
  useEffect(() => setShown(show), [show]);
  return show;
}
