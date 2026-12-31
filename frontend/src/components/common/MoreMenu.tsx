import { useRef, type ReactNode } from 'react';
import { orUndef, useNlddEvent } from '@/components/nldd/events';

/** A menu item with a React-shaped onClick. */
export function MenuAction({
  text,
  icon,
  onClick,
  destructive,
}: {
  text: string;
  icon?: string;
  onClick?: () => void;
  destructive?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'select', onClick);
  return (
    <nldd-menu-item
      ref={ref}
      text={text}
      {...(icon ? { icon } : {})}
      destructive={orUndef(destructive)}
    />
  );
}

/** The "more" button of a screen: everything that is not the first thing to do. For a row there is `RowActions`. */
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
