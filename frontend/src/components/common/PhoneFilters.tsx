import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Modal } from '@/components/common/Modal';
import type { MultiSelectOption } from '@/components/common/MultiSelect';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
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

/**
 * The top of a list screen on a phone: a search field over the full width, a
 * button that opens the filters in a sheet, and the actions of the screen.
 *
 * In an `nldd-toolbar` the search field and the filters have no place in the
 * overflow menu (it takes menu items only), so on a phone they were gone.
 */
export function PhoneFilterBar({
  search,
  filters,
  actions,
}: {
  search: ReactNode;
  /** `FilterGroup`s; without them there is no filter button. */
  filters?: ReactNode;
  actions?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <nldd-container layout="row" gap="8" vertical-alignment="center">
        <nldd-container grow width="0">{search}</nldd-container>
        {filters && (
          <NlddIconButton
            icon="filter"
            variant="secondary"
            accessibleLabel="Filters"
            onClick={() => setOpen(true)}
          />
        )}
        {actions}
      </nldd-container>
      {filters && (
        // A filter works at once, so there is nothing to abort: "Klaar".
        <Modal open={open} onClose={() => setOpen(false)} title="Filters" placement="right" size="sm" dismissText="Klaar">
          <nldd-container gap="24">{filters}</nldd-container>
        </Modal>
      )}
    </>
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

/** One filter in the sheet that takes several values, a row per option. */
export function FilterGroup({
  title,
  value,
  onChange,
  options,
  allLabel,
}: {
  title: string;
  value: Set<string>;
  onChange: (value: Set<string>) => void;
  options: MultiSelectOption[];
  allLabel: string;
}) {
  const all = options.length > 0 && options.every((o) => value.has(o.value));
  return (
    <nldd-container gap="8">
      <nldd-title size="display-6"><h2>{title}</h2></nldd-title>
      <nldd-list appearance="box-tinted" accessible-label={title}>
        <OptionRow
          type="checkbox"
          text={allLabel}
          checked={all}
          onSelect={() => onChange(all ? new Set() : new Set(options.map((o) => o.value)))}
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
              onChange(next);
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

/** A menu item with a React-shaped onClick. */
export function MenuAction({
  text,
  icon,
  onClick,
  href,
  destructive,
  disabled,
  selected,
}: {
  text: string;
  icon?: string;
  onClick?: () => void;
  /** Opens in a new tab. */
  href?: string;
  destructive?: boolean;
  disabled?: boolean;
  /** Set it, true or false, for one choice out of a group. */
  selected?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'select', onClick);
  return (
    <nldd-menu-item
      ref={ref}
      text={text}
      {...(icon ? { icon } : {})}
      {...(href ? { href, target: '_blank' } : {})}
      {...(selected !== undefined ? { type: 'radio', selected: orUndef(selected) } : {})}
      destructive={orUndef(destructive)}
      disabled={orUndef(disabled)}
    />
  );
}

/** The "more" button of a row or a screen: everything that is not the first thing to do. */
export function MoreMenu({
  accessibleLabel,
  variant = 'neutral-transparent',
  loading,
  children,
}: {
  accessibleLabel: string;
  variant?: 'neutral-transparent' | 'secondary';
  loading?: boolean;
  children: ReactNode;
}) {
  return (
    <nldd-icon-button
      icon="ellipsis"
      appearance={variant}
      accessible-label={accessibleLabel}
      popup-type="menu"
      loading={orUndef(loading)}
    >
      <nldd-menu slot="popup" placement="bottom-end">{children}</nldd-menu>
    </nldd-icon-button>
  );
}
