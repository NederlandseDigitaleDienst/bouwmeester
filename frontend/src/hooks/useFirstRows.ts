import { useState } from 'react';

/** Enough to fill the screen at once, and more per click for who asks for it. */
const FIRST = 40;
const STEP = 100;

/**
 * The first rows of a long list, with a way to get more (`MeerTonen`). Every row
 * is a handful of web components, so a few thousand at once freeze the page.
 */
export function useFirstRows<T>(rows: T[]) {
  const [count, setCount] = useState(FIRST);
  return {
    shown: rows.length > count ? rows.slice(0, count) : rows,
    hasMore: rows.length > count,
    showMore: () => setCount((n) => n + STEP),
  };
}
