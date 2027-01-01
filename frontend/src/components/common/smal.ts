import { createContext, useContext } from 'react';
import { useIsPhone } from '@/hooks/useMediaQuery';

/** Inside a window or column that is no wider than a phone or not much more. Filled by `Modal`. */
export const SmalContext = createContext(false);

/** A row has the width of a phone here: on a phone, and in a narrow window on a wide screen. */
export function useIsSmal(): boolean {
  const inVenster = useContext(SmalContext);
  return useIsPhone() || inVenster;
}
