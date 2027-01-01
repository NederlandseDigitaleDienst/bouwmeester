import { createContext } from 'react';

/** The titles of the windows that were on screen, by the id of what they show. */
const titles = new Map<string, string>();
export const rememberTitle = (id: string, title: string) => void titles.set(id, title);
export const titleOf = (id: string) => titles.get(id);

/** What lies under the window on top, so that it can name the way back. */
export interface PreviousWindow {
  /** The id of the window this is for. */
  for: string;
  title: string;
  back: () => void;
  /** Out of all of them, back to the page. */
  closeAll: () => void;
}

/** Filled by `DetailModals`, which knows every window that is open. */
export const PreviousWindowContext = createContext<PreviousWindow | null>(null);

/** The id of an open detail: some contexts keep more than the id. */
export const idOf = (item: unknown): string => (typeof item === 'string' ? item : (item as { id: string }).id);
