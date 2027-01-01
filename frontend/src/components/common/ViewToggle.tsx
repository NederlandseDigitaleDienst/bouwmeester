import { useCallback, useRef } from 'react';
import { ChoiceMenuButton } from '@/components/nldd/ChoiceMenuButton';
import { useIntentWithin } from '@/hooks/useIntent';
import { useIsCompact, useIsPhone } from '@/hooks/useMediaQuery';
import { eventValue, orUndef, useNlddEvent } from '@/components/nldd/events';

export interface ViewToggleOption<T extends string> {
  value: T;
  label: string;
  /** An nldd-icon name. Not needed with `variant="text"`. */
  icon?: string;
}

interface ViewToggleProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: ViewToggleOption<T>[];
  /** Names the group itself; the items only name the options inside it. */
  accessibleLabel?: string;
  /**
   * 'icon' (the default) shows only the icons, with the label as tooltip and
   * accessible name. A view switch is a tool next to filters and actions,
   * and as a text strip it read as a second level of navigation, and took
   * the width of two filters. 'text' is there for a choice whose options
   * have no recognisable icon.
   */
  variant?: 'text' | 'icon';
  /** Called when someone is about to choose, see `useIntent`. */
  onIntent?: (value: T) => void;
}

/**
 * One choice out of a few, laid out as a strip.
 *
 * `nldd-segmented-control` brings the radio semantics and the arrow-key
 * behaviour. A row of plain buttons gives a screen reader no indication that
 * they belong together or that only one can be active, so use this instead.
 *
 * The group carries a name of its own: a radiogroup without one is announced
 * as an unnamed set of options, so the listener hears "Bord, selected" with
 * nothing saying what is being chosen. Most call sites pick a view, so that is
 * the default; pass `accessibleLabel` where the choice is something else.
 *
 * Below `lg` a strip of icons becomes one square button with a menu, however
 * few options there are: a touch screen has no tooltip to say what the icons
 * stand for, and it leaves the line to the search field. A text strip becomes
 * a button with a menu on a phone when it has more than three options.
 */
export function ViewToggle<T extends string>({ accessibleLabel = 'Weergave', ...props }: ViewToggleProps<T>) {
  const phone = useIsPhone();
  const compact = useIsCompact();
  const iconOnly = props.variant !== 'text';
  if (iconOnly ? compact : phone && props.options.length > 3) {
    return (
      <ChoiceMenuButton
        value={props.value}
        onChange={props.onChange}
        options={props.options}
        accessibleLabel={accessibleLabel}
        iconOnly={iconOnly}
        placement={iconOnly ? 'bottom-end' : 'bottom-start'}
      />
    );
  }
  return <SegmentedToggle {...props} accessibleLabel={accessibleLabel} />;
}

function SegmentedToggle<T extends string>({
  value,
  onChange,
  options,
  accessibleLabel,
  variant = 'icon',
  onIntent,
}: ViewToggleProps<T>) {
  const ref = useRef<HTMLElement>(null);

  const handleChange = useCallback(
    (event: Event) => {
      const next = eventValue(event);
      if (!next || next === value) return;
      onChange(next as T);
      // What is chosen follows from `value`: the page may ask about unsaved
      // text first, and stay. The control has moved on by itself by now.
      if (ref.current) (ref.current as HTMLElement & { value: string }).value = value;
    },
    [onChange, value],
  );
  useNlddEvent(ref, 'change', handleChange);
  // React sets `value` as a property of the item; it never becomes an attribute.
  useIntentWithin(ref, (item) => (item as HTMLElement & { value?: string }).value, (item) => onIntent?.(item as T));

  return (
    <nldd-segmented-control
      ref={ref}
      type="radio"
      value={value}
      accessible-label={accessibleLabel}
      {...(variant === 'icon' ? { variant: 'icon' } : { width: 'fit-content' })}
    >
      {options.map((option) => (
        <nldd-segmented-control-item
          key={option.value}
          value={option.value}
          text={option.label}
          selected={orUndef(option.value === value)}
          {...(option.icon ? { icon: option.icon } : {})}
        />
      ))}
    </nldd-segmented-control>
  );
}
