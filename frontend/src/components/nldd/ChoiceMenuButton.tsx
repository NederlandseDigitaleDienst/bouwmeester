import { useRef } from 'react';
import { orUndef, useNlddEvent } from './events';

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  /** An nldd-icon name. */
  icon?: string;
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
  size = 'md',
}: {
  value: T;
  options: ChoiceOption<T>[];
  onChange: (value: T) => void;
  /** What is being chosen, such as "Weergave"; the current choice is added to it. */
  accessibleLabel: string;
  variant?: 'secondary' | 'neutral-transparent';
  placement?: 'bottom-start' | 'bottom-end';
  size?: 'sm' | 'md';
}) {
  const current = options.find((o) => o.value === value);
  return (
    <nldd-button
      appearance={variant}
      size={size}
      text={current?.label ?? accessibleLabel}
      accessible-label={current ? `${current.label}, ${accessibleLabel.toLowerCase()} kiezen` : accessibleLabel}
      {...(current?.icon ? { 'start-icon': current.icon } : {})}
      expandable
      popup-type="menu"
    >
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
    </nldd-button>
  );
}
