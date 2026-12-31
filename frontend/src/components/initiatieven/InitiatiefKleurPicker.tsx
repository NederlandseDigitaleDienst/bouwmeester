import { useCallback, useRef } from 'react';
import { INITIATIEF_COLORS } from '@/types';
import { eventValue, useNlddEvent } from '@/components/nldd/events';

/**
 * Pick an `Initiatief.kleur`.
 *
 * The value is an nldd color name, not a hex, and a swatch in such a color
 * brings its own Dutch name along.
 */
export function InitiatiefKleurPicker({
  value,
  onChange,
}: {
  value: string | null | undefined;
  onChange: (kleur: string) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(
    ref,
    'change',
    useCallback((event: Event) => onChange(eventValue(event)), [onChange]),
  );

  // No accessible-label here: every call site wraps this in an nldd-form-field,
  // which hands its own caption to the control and steps back from one that
  // names itself. Setting it would pre-empt that caption with a duplicate.
  return (
    <nldd-swatch-picker ref={ref} value={value ?? ''}>
      {INITIATIEF_COLORS.map((kleur) => (
        <nldd-swatch-picker-item key={kleur} value={kleur} color={kleur} />
      ))}
    </nldd-swatch-picker>
  );
}
