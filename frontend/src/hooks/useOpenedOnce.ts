import { useState } from 'react';

/**
 * True from the first time `open` is, and it stays true.
 *
 * A closed modal still runs its queries and renders its fields: together these
 * loaded the whole corpus, the organisation and the initiatieven on every page
 * start, in front of what the page itself was asking for. Mounted at first use
 * and kept after that, so closing still animates.
 */
export function useOpenedOnce(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  return opened || open;
}
