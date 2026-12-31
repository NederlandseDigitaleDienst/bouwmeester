import type { ReactNode } from 'react';

/**
 * The bar above a list: search and filters at the start, the actions at the
 * end, and the actions on a line of their own when there is no room beside.
 *
 * Not an `nldd-toolbar`: that moves what does not fit into its overflow menu,
 * and a search field cannot work there, so on a tablet it was simply gone.
 */
export function PageToolbar({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <nldd-container layout="wrap" gap="8" vertical-alignment="top">
      <nldd-container grow width="320px" layout="wrap" gap="8" vertical-alignment="bottom">
        {children}
      </nldd-container>
      {actions && (
        <nldd-container layout="row" width="fit-content" gap="8" vertical-alignment="center">
          {actions}
        </nldd-container>
      )}
    </nldd-container>
  );
}
