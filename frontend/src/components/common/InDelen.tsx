import type { ReactNode } from 'react';
import { useFirstRows } from '@/hooks/useFirstRows';
import { MeerTonen } from './MeerTonen';

/** A long list or table a part at a time: `children` draws the rows it gets. */
export function InDelen<T>({ rows, wat, children }: {
  rows: T[];
  /** What the list holds, in the plural. */
  wat: string;
  children: (shown: T[]) => ReactNode;
}) {
  const { shown, hasMore, auto, showMore } = useFirstRows(rows);
  return (
    <nldd-container gap="12">
      {children(shown)}
      {hasMore && <MeerTonen zichtbaar={shown.length} totaal={rows.length} wat={wat} auto={auto} onMeer={showMore} />}
    </nldd-container>
  );
}
