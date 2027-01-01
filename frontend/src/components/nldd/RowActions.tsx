import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MenuActionItem, type MenuAction } from './ActionMenu';

/**
 * The actions of a list row, behind one button with three dots at its end.
 *
 * Goes last in an `nldd-list-item` whose content is a segment of its own
 * (`nldd-list-item-segment width="full"`). The menu renders outside the list,
 * or a screen reader reads it as part of the row: on the page, or in the window
 * the list is in, because everything outside an open window is inert.
 */
export function RowActions({ rowName, actions }: { rowName: string; actions: MenuAction[] }) {
  const id = `row-actions-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const ref = useRef<HTMLElement>(null);
  const [host, setHost] = useState<Element | null>(null);
  useLayoutEffect(() => setHost(ref.current?.closest('nldd-sheet, nldd-window') ?? document.body), []);
  if (actions.length === 0) return null;
  return (
    <>
      <nldd-list-item-segment ref={ref} button popovertarget={id} popup-type="menu" accessible-label={`Acties voor ${rowName}`}>
        <nldd-icon-cell icon="ellipsis" size="20" color="secondary" />
      </nldd-list-item-segment>
      {host && createPortal(
        <nldd-menu id={id} placement="bottom-end" accessible-label={`Acties voor ${rowName}`}>
          {actions.map((action) => (
            <MenuActionItem key={action.text} {...action} />
          ))}
        </nldd-menu>,
        host,
      )}
    </>
  );
}
