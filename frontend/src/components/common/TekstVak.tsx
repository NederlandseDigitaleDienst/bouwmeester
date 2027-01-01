import { useRef } from 'react';
import { eventValue, useNlddEvent, useNlddValue } from '@/components/nldd/events';

/** A labelled field for a few lines of plain text. A description with markup is a `RichTextFormField`. */
export function TekstVak({ label, value, placeholder, maxLength = 500, rows = 2, onChange }: {
  label: string;
  value: string;
  placeholder?: string;
  maxLength?: number;
  rows?: number;
  onChange: (value: string) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', (event) => onChange(eventValue(event)));
  useNlddValue(ref, value);
  return (
    <nldd-form-field label={label}>
      <nldd-multi-line-text-field ref={ref} rows={rows} width="full" placeholder={placeholder} maxlength={maxLength} />
    </nldd-form-field>
  );
}
