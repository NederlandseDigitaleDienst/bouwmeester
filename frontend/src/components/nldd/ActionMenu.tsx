import { Fragment, useRef, type ReactNode } from 'react';
import { orUndef, useNlddEvent } from './events';

export interface MenuAction {
  text: string;
  /** An nldd-icon name. */
  icon?: string;
  onSelect?: () => void;
  /** Makes it a link, such as a download. */
  href?: string;
  disabled?: boolean;
  destructive?: boolean;
}

/** One action as a menu item, for a menu of your own such as one with groups. */
export function MenuActionItem({ text, icon, onSelect, href, disabled, destructive }: MenuAction) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'select', onSelect);
  return (
    <nldd-menu-item
      ref={ref}
      text={text}
      {...(icon ? { icon } : {})}
      {...(href ? { href } : {})}
      disabled={orUndef(disabled)}
      destructive={orUndef(destructive)}
    />
  );
}

interface ActionMenuProps {
  /** Names what the actions are about: "Acties voor Persoon A". */
  accessibleLabel: string;
  actions: MenuAction[];
  /** What comes after the actions, such as an `nldd-menu-group`. */
  children?: ReactNode;
  variant?: 'neutral-transparent' | 'secondary';
  loading?: boolean;
  /** `sm` behind a line of text, such as a note. */
  size?: 'sm';
  /** `toolbar` inside a title bar. */
  slot?: string;
}

/**
 * A button with three dots and the actions behind it, for a page, a title bar
 * or a line of a form. For a row in a list there is `RowActions`.
 */
export function ActionMenu({ accessibleLabel, actions, children, variant = 'neutral-transparent', loading, size, slot }: ActionMenuProps) {
  if (actions.length === 0 && !children) return null;
  return (
    <nldd-icon-button
      icon="ellipsis"
      appearance={variant}
      accessible-label={accessibleLabel}
      loading={orUndef(loading)}
      {...(size ? { size } : {})}
      {...(slot ? { slot } : {})}
    >
      {/* In the button's own slot, not at the document root: a menu outside an
          open sheet is inert. */}
      <nldd-menu slot="popup" placement="bottom-end" accessible-label={accessibleLabel}>
        {actions.map((action, i) => (
          <Fragment key={action.text}>
            {/* What cannot be undone stands apart from what people click through. */}
            {action.destructive && i > 0 && !actions[i - 1].destructive && <nldd-menu-divider />}
            <MenuActionItem {...action} />
          </Fragment>
        ))}
        {children}
      </nldd-menu>
    </nldd-icon-button>
  );
}
