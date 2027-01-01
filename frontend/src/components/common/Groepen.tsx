import { useState, type ReactNode } from 'react';
import { SCREEN } from '@/hooks/useFirstRows';
import { VerderBijScrollen } from './VerderBijScrollen';

/**
 * Lists under each other, each under its own heading. Every one of them starts
 * with a screenful of rows, so together they can be a long page that nobody
 * scrolled down yet: the groups that fill the screen come first, and the next
 * one when the end comes near.
 */
export function Groepen<G>({ groepen, aantal, gap = '24', children }: {
  groepen: G[];
  /** How many rows a group has. */
  aantal: (groep: G) => number;
  gap?: '16' | '24';
  /** Draws one group, with its `key`. */
  children: (groep: G) => ReactNode;
}) {
  const [screens, setScreens] = useState(1);
  let rows = 0;
  let shown = 0;
  while (shown < groepen.length && rows < screens * SCREEN) rows += Math.min(aantal(groepen[shown++]), SCREEN);
  return (
    <nldd-container gap={gap}>
      {groepen.slice(0, shown).map(children)}
      {shown < groepen.length && <VerderBijScrollen key={shown} onVerder={() => setScreens((n) => n + 1)} />}
    </nldd-container>
  );
}
