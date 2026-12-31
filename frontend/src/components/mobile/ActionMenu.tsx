import { useRef } from 'react';
import { orUndef, useNlddEvent } from '@/components/nldd/events';

export interface MenuAction {
  text: string;
  icon?: string;
  destructive?: boolean;
  onSelect: () => void;
}

function ActionItem({ text, icon, destructive, onSelect }: MenuAction) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'select', onSelect);
  return (
    <nldd-menu-item ref={ref} text={text} destructive={orUndef(destructive)} {...(icon ? { icon } : {})} />
  );
}

interface ActionMenuProps {
  /** Names what the actions are about: "Acties voor Persoon A". */
  accessibleLabel: string;
  actions: MenuAction[];
  /** `toolbar` inside the title bar of a Modal. */
  slot?: string;
}

/** The three dots with everything you can do to one thing, for where a row of buttons does not fit. */
export function ActionMenu({ accessibleLabel, actions, slot }: ActionMenuProps) {
  if (actions.length === 0) return null;
  return (
    <nldd-icon-button
      icon="ellipsis"
      appearance="neutral-transparent"
      accessible-label={accessibleLabel}
      {...(slot ? { slot } : {})}
    >
      {/* In the button's own slot, not at the document root: a menu outside an
          open sheet is inert. */}
      <nldd-menu slot="popup" placement="bottom-end" accessible-label={accessibleLabel}>
        {actions.map((action) => (
          <ActionItem key={action.text} {...action} />
        ))}
      </nldd-menu>
    </nldd-icon-button>
  );
}
