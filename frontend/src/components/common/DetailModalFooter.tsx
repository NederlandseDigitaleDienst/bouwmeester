import type { ReactNode } from 'react';
import { NlddButton } from '@/components/nldd/NlddButton';

interface DetailModalFooterProps {
  actions: ReactNode;
  /** Set when this person may delete it. */
  onDelete?: () => void;
  disabled?: boolean;
}

/**
 * The footer of a detail modal: its own actions on the left, deleting quietly
 * at the far end. Closing is in the title bar, so it is not here as well.
 *
 * The distance is deliberate, and so is the plain button: the confirmation
 * dialog is where deleting gets its warning color.
 */
export function DetailModalFooter({ actions, onDelete, disabled }: DetailModalFooterProps) {
  return (
    <nldd-container layout="row" gap="8" vertical-alignment="center" width="full">
      {/* The left half takes the leftover space, which is what pushes delete to
          the far end. */}
      <nldd-container
        grow width="0"
        layout="wrap"
        gap="8"
        vertical-alignment="center"
      >
        {actions}
      </nldd-container>
      {onDelete && (
        <NlddButton variant="neutral-transparent" startIcon="trash" compactBelowSm onClick={onDelete} disabled={disabled} text="Verwijderen" />
      )}
    </nldd-container>
  );
}
