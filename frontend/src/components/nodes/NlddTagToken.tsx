import { useRef } from 'react';
import { Badge } from '@/components/common/Badge';
import { useNlddEvent } from '@/components/nldd/events';

/** A tag on a node, with a cross to take it off. Without the right to do that it is a plain label. */
export function NlddTagToken({ text, onDismiss }: { text: string; onDismiss?: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'dismiss', onDismiss);
  if (!onDismiss) return <Badge color="coolgray">{text}</Badge>;
  return <nldd-token ref={ref} text={text} control="dismiss" dismiss-text={`Verwijder tag ${text}`} />;
}
