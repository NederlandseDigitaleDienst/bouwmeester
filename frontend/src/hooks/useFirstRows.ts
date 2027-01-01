import { useState } from 'react';

/** What fits on a large screen. The rest follows when someone scrolls that way. */
export const SCREEN = 12;
/** The same for cards in the column of a board. */
export const SCREEN_OF_CARDS = 8;
/** From here on only for who asks for it. */
const FIRST = 40;
const STEP = 100;

/**
 * The first rows of a long list, with a way to get more (`MeerTonen`). Every row
 * is a handful of web components, so opening a page, a window or a menu takes
 * longer with every row there is. So a screenful first, the next part by itself
 * once the end of the list comes near (`auto`), and after that with a button.
 */
export function useFirstRows<T>(rows: T[], screen = SCREEN) {
  const [count, setCount] = useState(screen);
  const auto = count < FIRST;
  return {
    shown: rows.length > count ? rows.slice(0, count) : rows,
    hasMore: rows.length > count,
    auto,
    showMore: () => setCount((n) => (n < FIRST ? Math.min(FIRST, n + screen) : n + STEP)),
  };
}
