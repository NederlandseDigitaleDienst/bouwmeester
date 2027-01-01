import type { ReactNode } from 'react';

interface MetadataItem {
  label: string;
  /** Nothing to show (null, undefined, false, '') leaves the item out. */
  value: ReactNode;
  /** 2 takes the full width, for a long value such as a URL. */
  span?: 1 | 2;
}

interface DetailMetadataGridProps {
  items: MetadataItem[];
}

/**
 * The label/value pairs in a detail view, as many per row as fit.
 *
 * The label is small and gray, the value in the normal text color: the value is
 * what someone came to read. An item that asks for the full width interrupts
 * the grid, which has no span, so the source order stays the reading order.
 */
export function DetailMetadataGrid({ items }: DetailMetadataGridProps) {
  const visibleItems = items.filter((item) => item.value != null && item.value !== false && item.value !== '');
  if (visibleItems.length === 0) return null;

  const renderItem = (item: MetadataItem, index: number) => (
    <nldd-container key={`${item.label}-${index}`} gap="4">
      <nldd-text size="xs" weight="medium" color="secondary">
        <p>{item.label}</p>
      </nldd-text>
      {/* A value that is an element brings its own markup. Inside the inline
          span a container has no width to measure: a name broke after every
          word there. */}
      {typeof item.value === 'object' ? (
        item.value
      ) : (
        <nldd-text size="sm">
          <span>{item.value}</span>
        </nldd-text>
      )}
    </nldd-container>
  );

  const runs: { full: boolean; items: MetadataItem[] }[] = [];
  for (const item of visibleItems) {
    const full = item.span === 2;
    const last = runs[runs.length - 1];
    if (last && last.full === full) last.items.push(item);
    else runs.push({ full, items: [item] });
  }

  return (
    <nldd-container gap="16">
      {runs.map((run, index) =>
        run.full ? (
          <nldd-container key={index} gap="16">
            {run.items.map(renderItem)}
          </nldd-container>
        ) : (
          <nldd-collection key={index} layout="grid" item-min-width="176px" gap="16">
            {run.items.map(renderItem)}
          </nldd-collection>
        ),
      )}
    </nldd-container>
  );
}
