import { useCallback, useRef } from 'react';
import type { MultiSelectOption } from '@/components/common/MultiSelect';
import { eventValue, orUndef, useNlddEvent } from '@/components/nldd/events';

/** `nldd-search-field` with its `input` event bridged to React. */
export function SearchField({
  value,
  onChange,
  placeholder,
  accessibleLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  accessibleLabel: string;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'input', useCallback((e: Event) => onChange(eventValue(e)), [onChange]));
  return (
    <nldd-search-field
      ref={ref}
      value={value}
      placeholder={placeholder}
      accessible-label={accessibleLabel}
    />
  );
}

function OptionRow({
  type,
  text,
  checked,
  onSelect,
}: {
  type: 'checkbox' | 'radio';
  text: string;
  checked: boolean;
  onSelect: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'change', onSelect);
  return (
    <nldd-list-item ref={ref} {...{ [type]: true }} checked={orUndef(checked)}>
      <nldd-text-cell text={text} />
      <nldd-spacer-cell size="8" />
      {type === 'checkbox' ? (
        <nldd-cell>
          <nldd-checkbox decorative checked={orUndef(checked)} />
        </nldd-cell>
      ) : (
        checked && <nldd-icon-cell icon="check-mark" size="20" color="accent" />
      )}
    </nldd-list-item>
  );
}

/**
 * One filter in the sheet that takes several values, a row per option.
 *
 * With `emptyIsAll` an empty set is the filter being off: "Alle" is checked
 * then, and checking one option narrows the list to that option at once.
 */
export function FilterGroup({
  title,
  value,
  onChange,
  options,
  allLabel,
  emptyIsAll = false,
}: {
  title: string;
  value: Set<string>;
  onChange: (value: Set<string>) => void;
  options: MultiSelectOption[];
  allLabel: string;
  emptyIsAll?: boolean;
}) {
  const complete = (set: Set<string>) => options.length > 0 && options.every((o) => set.has(o.value));
  const all = emptyIsAll ? value.size === 0 || complete(value) : complete(value);
  return (
    <nldd-container gap="8">
      <nldd-title size="display-6"><h2>{title}</h2></nldd-title>
      <nldd-list appearance="box-tinted" accessible-label={title}>
        <OptionRow
          type="checkbox"
          text={allLabel}
          checked={all}
          onSelect={() => onChange(all || emptyIsAll ? new Set() : new Set(options.map((o) => o.value)))}
        />
        {options.map((option) => (
          <OptionRow
            key={option.value}
            type="checkbox"
            text={option.label}
            checked={value.has(option.value)}
            onSelect={() => {
              const next = new Set(value);
              if (!next.delete(option.value)) next.add(option.value);
              onChange(emptyIsAll && complete(next) ? new Set() : next);
            }}
          />
        ))}
      </nldd-list>
    </nldd-container>
  );
}

/** One filter in the sheet that takes a single value. */
export function ChoiceGroup({
  title,
  value,
  onChange,
  options,
}: {
  title: string;
  value: string;
  onChange: (value: string) => void;
  options: MultiSelectOption[];
}) {
  return (
    <nldd-container gap="8">
      <nldd-title size="display-6"><h2>{title}</h2></nldd-title>
      <nldd-list type="radiogroup" appearance="box-tinted" accessible-label={title}>
        {options.map((option) => (
          <OptionRow
            key={option.value}
            type="radio"
            text={option.label}
            checked={value === option.value}
            onSelect={() => onChange(option.value)}
          />
        ))}
      </nldd-list>
    </nldd-container>
  );
}

function FilterToken({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'dismiss', onDismiss);
  return <nldd-token ref={ref} text={text} control="dismiss" />;
}

/**
 * What the filter lets through, above the list: in the sheet it is out of
 * sight. Nothing while the filter does not narrow the list. Taking the last
 * value away brings everything back instead of leaving an empty list.
 */
export function ActiveFilters({
  value,
  onChange,
  options,
}: {
  value: Set<string>;
  onChange: (value: Set<string>) => void;
  options: MultiSelectOption[];
}) {
  const active = options.filter((o) => value.has(o.value));
  if (active.length === 0 || active.length === options.length) return null;
  return (
    <nldd-container layout="wrap" gap="8">
      {active.map((option) => (
        <FilterToken
          key={option.value}
          text={option.label}
          onDismiss={() => {
            const next = new Set(value);
            next.delete(option.value);
            onChange(next.size > 0 ? next : new Set(options.map((o) => o.value)));
          }}
        />
      ))}
    </nldd-container>
  );
}
