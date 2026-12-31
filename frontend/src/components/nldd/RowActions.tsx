import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { orUndef, useNlddEvent } from './events';

export interface RowAction {
  text: string;
  /** An nldd-icon name. */
  icon?: string;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
}

/** One action as a menu item. */
export function RowActionItem({ text, icon, onSelect, disabled, destructive }: RowAction) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'select', onSelect);
  return (
    <nldd-menu-item
      ref={ref}
      text={text}
      {...(icon ? { icon } : {})}
      disabled={orUndef(disabled)}
      destructive={orUndef(destructive)}
    />
  );
}

/**
 * The actions of a list row, behind one button with three dots at its end.
 *
 * Goes last in an `nldd-list-item` whose content is a segment of its own
 * (`nldd-list-item-segment width="full"`). The menu renders outside the list,
 * or a screen reader reads it as part of the row.
 */
export function RowActions({ rowName, actions }: { rowName: string; actions: RowAction[] }) {
  const id = `row-actions-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  if (actions.length === 0) return null;
  return (
    <>
      <nldd-list-item-segment button popovertarget={id} popup-type="menu" accessible-label={`Acties voor ${rowName}`}>
        <nldd-icon-cell icon="ellipsis" size="20" color="secondary" />
      </nldd-list-item-segment>
      {createPortal(
        <nldd-menu id={id} placement="bottom-end" accessible-label={`Acties voor ${rowName}`}>
          {actions.map((action) => (
            <RowActionItem key={action.text} {...action} />
          ))}
        </nldd-menu>,
        document.body,
      )}
    </>
  );
}
