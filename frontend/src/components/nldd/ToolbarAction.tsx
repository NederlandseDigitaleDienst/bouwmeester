import { useRef } from 'react';
import { orUndef, useNlddEvent } from './events';
import { NlddButton } from './NlddButton';

/** A toolbar button with the same action in the overflow menu. */
export function ToolbarAction({ priority, variant, text, icon, onSelect, disabled }: {
  priority: number;
  variant: 'primary' | 'secondary' | 'neutral-transparent' | 'critical-transparent';
  text: string;
  icon?: string;
  onSelect: () => void;
  disabled?: boolean;
}) {
  const itemRef = useRef<HTMLElement>(null);
  useNlddEvent(itemRef, 'select', onSelect);
  return (
    <nldd-toolbar-item slot="end" priority={priority}>
      <NlddButton variant={variant} text={text} onClick={onSelect} disabled={disabled} />
      <nldd-menu-item ref={itemRef} slot="overflow" text={text} {...(icon ? { icon } : {})} disabled={orUndef(disabled)} />
    </nldd-toolbar-item>
  );
}
