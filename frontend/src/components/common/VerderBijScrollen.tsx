import { useRef } from 'react';
import { useNearScreen } from '@/hooks/useNearScreen';

/** The end of what is drawn so far: asks for more once someone gets near it. */
export function VerderBijScrollen({ onVerder }: { onVerder: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNearScreen(ref, onVerder);
  return <nldd-container ref={ref} min-height="1px" />;
}
