import { useRef } from 'react';
import { orUndef, useNlddEvent } from './events';

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  /** An nldd-icon name. */
  icon?: string;
  /** How many things wait behind it; 0 shows nothing. */
  count?: number;
}

function ChoiceItem({ text, icon, selected, onSelect }: { text: string; icon?: string; selected: boolean; onSelect: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'select', onSelect);
  return (
    <nldd-menu-item
      ref={ref}
      type="radio"
      text={text}
      selected={orUndef(selected)}
      {...(icon ? { icon } : {})}
    />
  );
}

/**
 * A button that names the current choice and opens a menu with the others.
 *
 * The phone counterpart of a tab bar or a segmented control: every option
 * keeps its full label, however many there are and however large the text is.
 */
export function ChoiceMenuButton<T extends string>({
  value,
  options,
  onChange,
  accessibleLabel,
  variant = 'secondary',
  placement = 'bottom-start',
  iconOnly = false,
  icon,
}: {
  value: T;
  options: ChoiceOption<T>[];
  onChange: (value: T) => void;
  /** What is being chosen, such as "Weergave"; the current choice is added to it. */
  accessibleLabel: string;
  variant?: 'secondary' | 'neutral-transparent';
  placement?: 'bottom-start' | 'bottom-end';
  /** A square button with the icon of the current choice, for a `PageToolbar` on a phone. */
  iconOnly?: boolean;
  /** One icon for the button itself, when the choices have none. */
  icon?: string;
}) {
  const current = options.find((o) => o.value === value);
  const buttonIcon = icon ?? current?.icon;
  const name = current ? `${current.label}, ${accessibleLabel.toLowerCase()} kiezen` : accessibleLabel;
  const menu = (
    <nldd-menu slot="popup" placement={placement} accessible-label={accessibleLabel}>
      {options.map((o) => (
        <ChoiceItem
          key={o.value}
          text={o.label}
          icon={o.icon}
          selected={o.value === value}
          onSelect={() => o.value !== value && onChange(o.value)}
        />
      ))}
    </nldd-menu>
  );
  if (iconOnly && buttonIcon) {
    return (
      <nldd-icon-button appearance={variant} icon={buttonIcon} accessible-label={name}>
        {menu}
      </nldd-icon-button>
    );
  }
  return (
    <nldd-button
      appearance={variant}
      text={current?.label ?? accessibleLabel}
      accessible-label={name}
      {...(buttonIcon ? { 'start-icon': buttonIcon } : {})}
      expandable
      popup-type="menu"
    >
      {menu}
    </nldd-button>
  );
}
