import type { ReactNode } from 'react';
import { Eigenschap, Eigenschappen, Waarde } from './DetailVelden';

interface MetadataItem {
  label: string;
  /** Nothing to show (null, undefined, false, '') leaves the item out. */
  value: ReactNode;
}

interface DetailMetadataGridProps {
  items: MetadataItem[];
  /** Rows that can be changed (`KeuzeVeld`, `PersoonVeld`), above the others. */
  children?: ReactNode;
}

/**
 * Facts that are only read, in the same rows as the fields of a window
 * (`Eigenschappen`): the label on the left, the value beside it.
 */
export function DetailMetadataGrid({ items, children }: DetailMetadataGridProps) {
  const visibleItems = items.filter((item) => item.value != null && item.value !== false && item.value !== '');
  if (visibleItems.length === 0 && !children) return null;

  return (
    <Eigenschappen>
      {children}
      {visibleItems.map((item, index) => (
        <Eigenschap key={`${item.label}-${index}`} label={item.label}>
          {/* A value that is an element brings its own markup. */}
          {typeof item.value === 'object' ? item.value : <Waarde>{item.value}</Waarde>}
        </Eigenschap>
      ))}
    </Eigenschappen>
  );
}
