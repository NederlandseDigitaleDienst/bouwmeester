import { useCallback, useRef, type ReactNode } from 'react';
import { ChoiceMenuButton } from '@/components/nldd/ChoiceMenuButton';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { eventValue, orUndef, useNlddEvent } from '@/components/nldd/events';

export interface ViewToggleOption<T extends string> {
  value: T;
  label: string;
  /**
   * An `<Icon />` element, which is what all eleven call sites pass today, or
   * a bare nldd-icon name.
   *
   * The name is the shorter route: `nldd-segmented-control-item` has its own
   * `icon` attribute, and these call sites already use real design-system
   * names, so `icon: 'list'` skips the wrapper entirely.
   */
  icon?: ReactNode | string;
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
  /** 'md' next to buttons of that size; an nldd-toolbar sets it by itself. */
  size?: 'sm' | 'md';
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
 * nothing saying what is being chosen. Every call site today picks a view, so
 * that is the default; pass `accessibleLabel` where the choice is something
 * else.
 *
 * On a phone a choice out of more than three becomes a button with a menu: a
 * row of bare icons there has no tooltip to say what they stand for.
 */
export function ViewToggle<T extends string>(props: ViewToggleProps<T>) {
  const phone = useIsPhone();
  if (phone && props.options.length > 3) {
    return (
      <ChoiceMenuButton
        value={props.value}
        onChange={props.onChange}
        options={props.options.map((o) => ({
          value: o.value,
          label: o.label,
          icon: typeof o.icon === 'string' ? o.icon : undefined,
        }))}
        accessibleLabel={props.accessibleLabel ?? 'Weergave'}
        size={props.size}
      />
    );
  }
  return <SegmentedToggle {...props} />;
}

function SegmentedToggle<T extends string>({
  value,
  onChange,
  options,
  accessibleLabel = 'Weergave',
  variant = 'icon',
  size = 'sm',
}: ViewToggleProps<T>) {
  const ref = useRef<HTMLElement>(null);

  const handleChange = useCallback(
    (event: Event) => {
      const next = eventValue(event);
      if (next) onChange(next as T);
    },
    [onChange],
  );
  useNlddEvent(ref, 'change', handleChange);

  return (
    <nldd-segmented-control
      ref={ref}
      type="radio"
      size={size}
      value={value}
      accessible-label={accessibleLabel}
      {...(variant === 'icon' ? { variant: 'icon' } : { className: 'keep-label-width' })}
    >
      {options.map((option) => (
        <nldd-segmented-control-item
          key={option.value}
          value={option.value}
          text={option.label}
          selected={orUndef(option.value === value)}
          {...(typeof option.icon === 'string' ? { icon: option.icon } : {})}
        >
          {/* A non-string icon renders through the icon slot instead of the
              `icon` attribute. */}
          {option.icon && typeof option.icon !== 'string' ? (
            <span slot="icon">{option.icon}</span>
          ) : null}
        </nldd-segmented-control-item>
      ))}
    </nldd-segmented-control>
  );
}
