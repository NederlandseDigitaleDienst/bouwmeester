import { useRef } from 'react';
import { orUndef, useNlddEvent } from '@/components/nldd/events';

/** One setting that is on or off. */
export function Schakelaar({ label, aan, onWissel }: { label: string; aan: boolean; onWissel: () => void }) {
  const ref = useRef<HTMLElement & { checked?: boolean }>(null);
  // De schakelaar zet zichzelf om; terug naar wat bewaard is, tot dat verandert.
  useNlddEvent(ref, 'change', () => {
    if (ref.current) ref.current.checked = aan;
    onWissel();
  });
  return <nldd-switch-field ref={ref} checked={orUndef(aan)} label={label} />;
}
