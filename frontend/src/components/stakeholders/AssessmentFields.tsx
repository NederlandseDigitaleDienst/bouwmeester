import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/components/common/Badge';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { ScoreKeuze } from '@/components/common/ScoreKeuze';
import { Select } from '@/components/common/Select';
import { eventValue, useNlddEvent, useNlddValue } from '@/components/nldd/events';
import { STAKEHOLDER_HOUDING_LABELS } from '@/types';
import type { EntityColor, StakeholderAssessmentUpdate, StakeholderHouding } from '@/types';

const HOUDING_OPTIONS: StakeholderHouding[] = [
  'tegen',
  'kritisch',
  'neutraal',
  'welwillend',
  'voorstander',
];

// '' is a real, selectable "no value" option here, so it is part of the list
// rather than Select's disabled placeholder.
const EMPTY_OPTION = { value: '', label: '-' };
const HOUDING_SELECT_OPTIONS = [
  EMPTY_OPTION,
  ...HOUDING_OPTIONS.map((h) => ({ value: h, label: STAKEHOLDER_HOUDING_LABELS[h] })),
];

/** Houding -> Badge color. */
const HOUDING_BADGE_COLOR: Record<StakeholderHouding, EntityColor> = {
  tegen: 'rood',
  kritisch: 'oranje',
  neutraal: 'donkerblauw',
  welwillend: 'mosgroen',
  voorstander: 'groen',
};

/** How someone stands, as a label in a row. */
export function HoudingBadge({ houding }: { houding: StakeholderHouding }) {
  return <Badge color={HOUDING_BADGE_COLOR[houding]}>{STAKEHOLDER_HOUDING_LABELS[houding]}</Badge>;
}

interface AssessmentFieldsProps {
  /** Nothing yet: the first field someone fills in makes it. */
  assessment?: Required<Pick<StakeholderAssessmentUpdate, 'belang' | 'invloed' | 'houding' | 'notitie'>>;
  onChange: (patch: StakeholderAssessmentUpdate) => void;
  readOnly?: boolean;
  disabled?: boolean;
}

/** Belang, invloed, houding and a note about one person, each saved as it changes. */
export function AssessmentFields({ assessment, onChange, readOnly = false, disabled }: AssessmentFieldsProps) {
  const notitie = assessment?.notitie ?? null;
  return (
    <nldd-container gap="8">
      <nldd-container layout="grid" column-count={3} sm-column-count={2} gap="8">
        <ScoreKeuze
          size="sm"
          label="Belang"
          value={assessment?.belang ?? null}
          onChange={(belang) => onChange({ belang })}
          disabled={readOnly || disabled}
        />
        <ScoreKeuze
          size="sm"
          label="Invloed"
          value={assessment?.invloed ?? null}
          onChange={(invloed) => onChange({ invloed })}
          disabled={readOnly || disabled}
        />
        <HoudingSelect
          value={assessment?.houding ?? null}
          onChange={(houding) => onChange({ houding })}
          readOnly={readOnly}
          disabled={disabled}
        />
      </nldd-container>
      {!readOnly && <NoteEditor value={notitie} onPersist={(value) => onChange({ notitie: value })} />}
      {readOnly && notitie && <RichTextDisplay content={notitie} fallback="" />}
    </nldd-container>
  );
}

function HoudingSelect({
  value,
  onChange,
  readOnly,
  disabled,
}: {
  value: StakeholderHouding | null;
  onChange: (v: StakeholderHouding | null) => void;
  readOnly?: boolean;
  disabled?: boolean;
}) {
  if (readOnly) {
    return (
      <nldd-container gap="2">
        <nldd-text size="xs" color="secondary"><p>Houding</p></nldd-text>
        {value ? <HoudingBadge houding={value} /> : (
          <nldd-text size="sm" color="secondary"><p>-</p></nldd-text>
        )}
      </nldd-container>
    );
  }

  return (
    <nldd-form-field label="Houding">
      <Select
        aria-label="Houding"
        size="sm"
        disabled={disabled}
        value={value ?? ''}
        onChange={(e) =>
          onChange(e.target.value === '' ? null : (e.target.value as StakeholderHouding))
        }
        options={HOUDING_SELECT_OPTIONS}
      />
    </nldd-form-field>
  );
}

function NoteEditor({
  value,
  onPersist,
}: {
  value: string | null;
  onPersist: (v: string | null) => void;
}) {
  // Local draft so typing doesn't fire a PUT per keystroke. Persist on blur.
  // Sync from server only when not actively editing.
  const [draft, setDraft] = useState(value ?? '');
  const [focused, setFocused] = useState(false);
  const ref = useRef<HTMLElement & { value?: string }>(null);

  useEffect(() => {
    if (!focused) {
      setDraft(value ?? '');
    }
  }, [value, focused]);

  useNlddValue(ref, draft);
  useNlddEvent(ref, 'input', (e) => setDraft(eventValue(e)));
  useNlddEvent(ref, 'focus', () => setFocused(true));
  useNlddEvent(ref, 'blur', () => {
    setFocused(false);
    const next = draft.trim() ? draft : null;
    if (next !== (value ?? null)) {
      onPersist(next);
    }
  });

  return (
    <nldd-multi-line-text-field
      ref={ref}
      placeholder="Notitie (optioneel)"
      rows={2}
      accessible-label="Notitie"
    />
  );
}
