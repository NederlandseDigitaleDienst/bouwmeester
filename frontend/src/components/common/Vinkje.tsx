import { useEffect, useRef } from 'react';
import { checkedValue, orUndef, useNlddEvent } from '@/components/nldd/events';

interface VinkjeProps {
  label: string;
  checked: boolean;
  onChange: (aan: boolean) => void;
  disabled?: boolean;
  /** Some of what is under it is on. */
  deels?: boolean;
  /** Why it cannot stay like this, in words under it. */
  fout?: string;
  /** Marks it as wrong where the words stand somewhere else. */
  invalid?: boolean;
  /** One line of explanation under the label, also read out with it. */
  uitleg?: string | null;
}

/**
 * The checkbox of every form and filter.
 *
 * `nldd-checkbox-field` reports one click twice, with the same state. Only a
 * state that differs from the last one counts, so that a caller may save on it.
 */
export function Vinkje({ label, checked, onChange, disabled, deels, fout, invalid, uitleg }: VinkjeProps) {
  const ref = useRef<HTMLElement>(null);
  const uitlegRef = useRef<HTMLElement>(null);
  const laatste = useRef(checked);
  useEffect(() => {
    laatste.current = checked;
  }, [checked]);
  // The element takes its description as a reference to an element: an id does not reach into its shadow root.
  useEffect(() => {
    const el = ref.current as (HTMLElement & { describedByElements?: readonly Element[] }) | null;
    if (el && uitlegRef.current) el.describedByElements = [uitlegRef.current];
  }, [uitleg]);
  useNlddEvent(ref, 'change', (event) => {
    const aan = checkedValue(event);
    if (aan === laatste.current) return;
    laatste.current = aan;
    onChange(aan);
  });

  const vinkje = (
    <nldd-checkbox-field
      ref={ref}
      label={label}
      checked={orUndef(checked)}
      disabled={orUndef(disabled)}
      indeterminate={orUndef(deels)}
      invalid={orUndef(invalid || !!fout)}
    />
  );
  if (!uitleg && !fout) return vinkje;
  return (
    <nldd-container gap="2">
      {vinkje}
      {uitleg && (
        // Under the label, beside the box.
        <nldd-container padding-left="28">
          <nldd-text ref={uitlegRef} size="xs" color="secondary"><p>{uitleg}</p></nldd-text>
        </nldd-container>
      )}
      {fout && <nldd-text size="sm" color="critical" role="alert"><p>{fout}</p></nldd-text>}
    </nldd-container>
  );
}
