import { useRef } from 'react';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { useUIStore } from '@/store/ui';

/** Who works in a circle starts with that; this shows the rest. One choice for the units and the people. */
export function HeleOverheidCheckbox() {
  const { heleOverheid, setHeleOverheid } = useUIStore();
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'change', (e: Event) => setHeleOverheid(!!(e as CustomEvent<{ checked?: boolean }>).detail?.checked));
  return <nldd-checkbox-field ref={ref} label="Hele overheid" checked={orUndef(heleOverheid)} />;
}
