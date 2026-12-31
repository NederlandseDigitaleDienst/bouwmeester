import { useRef } from 'react';
import type { RowAction } from '@/components/nldd/RowActions';
import { orUndef, useNlddEvent } from '@/components/nldd/events';

function ActionItem({ text, icon, destructive, disabled, onSelect }: RowAction) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'select', onSelect);
  return (
    <nldd-menu-item
      ref={ref}
      text={text}
      destructive={orUndef(destructive)}
      disabled={orUndef(disabled)}
      {...(icon ? { icon } : {})}
    />
  );
}

interface ActionMenuProps {
  /** Names what the actions are about: "Acties voor Persoon A". */
  accessibleLabel: string;
  actions: RowAction[];
  /** `toolbar` inside the title bar of a Modal. */
  slot?: string;
}

/**
 * The three dots with what you can do to the thing a title bar or page is
 * about. For a row in a list there is `RowActions`.
 */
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
