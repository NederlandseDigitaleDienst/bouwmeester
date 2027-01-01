import type { ReactNode } from 'react';

interface LeesKolomProps {
  /** `24` between subjects, `12` between blocks that belong together. */
  gap?: '12' | '16' | '24';
  children: ReactNode;
}

/**
 * The one width for settings, forms and text on a page, from the left like
 * every list. Without it lines get too long to read on a wide screen; with a
 * width per page the edge jumps when you go from one to the next.
 */
export function LeesKolom({ gap = '24', children }: LeesKolomProps) {
  return <nldd-container max-width="768px" gap={gap}>{children}</nldd-container>;
}
