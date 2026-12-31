import { useRef } from 'react';
import { eventValue, useNlddEvent, useNlddValue } from '@/components/nldd/events';
import { VOCABULARY_LABELS, type VocabularyId } from '@/vocabulary';

/** The vocabulary choice, as one control rather than a row of buttons. */
export function VocabularySwitch({
  value,
  onChange,
  size = 'md',
}: {
  value: VocabularyId;
  onChange: (id: VocabularyId) => void;
  size?: 'sm' | 'md';
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddValue(ref, value);
  useNlddEvent(ref, 'change', (e) => onChange(eventValue(e) as VocabularyId));
  return (
    <nldd-segmented-control
      ref={ref}
      type="radio"
      size={size}
      value={value}
      accessible-label="Woordenlijst"
      className="keep-label-width"
    >
      {(Object.keys(VOCABULARY_LABELS) as VocabularyId[]).map((id) => (
        <nldd-segmented-control-item key={id} value={id} text={VOCABULARY_LABELS[id]} />
      ))}
    </nldd-segmented-control>
  );
}
