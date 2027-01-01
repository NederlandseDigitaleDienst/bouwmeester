import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useUIStore } from '@/store/ui';

/**
 * Whether a detail can stand beside its list, as a third column. Only where the
 * menu, the list and the detail all have room; otherwise it is the sheet it is
 * everywhere else. The assistant has the same place: while it is open the
 * detail waits behind it, and choosing something in the list closes it.
 */
export function useKolom(): boolean {
  const wide = useMediaQuery('(min-width: 1440px)');
  const host = useUIStore((s) => s.inspectorHost);
  return wide && !!host;
}

/** What the open column wants to ask before it shows something else. */
let guard: ((next: () => void) => void) | null = null;

export const setKolomGuard = (ask: typeof guard) => {
  guard = ask;
};

/** Goes on after the open column, if there is one, asked about text that is not saved. */
export const askKolom = (next: () => void) => {
  if (guard) guard(next);
  else next();
};

/** Goes on to something else in the column. */
export const leaveKolom = (next: () => void) => {
  useUIStore.getState().setChatOpen(false);
  askKolom(next);
};
