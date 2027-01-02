import { useRef } from 'react';
import { orUndef, useNlddEvent } from '@/components/nldd/events';

/** Opens the row, next to the part that opens the person's card. */
export function ExpandSegment({ label, expanded, onToggle }: { label: string; expanded: boolean; onToggle: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onToggle);
  return (
    <nldd-list-item-segment
      ref={ref}
      button
      width="fit-content"
      expanded={orUndef(expanded)}
      disclosure
      accessible-label={label}
    >
      <nldd-icon-cell icon={expanded ? 'chevron-up' : 'chevron-down'} size="20" color="secondary" />
    </nldd-list-item-segment>
  );
}
