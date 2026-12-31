import { useState, type ReactNode } from 'react';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useIsCompact } from '@/hooks/useMediaQuery';
import { Modal } from './Modal';

/**
 * The filters of a list. In place on a wide screen; below `lg` behind
 * one button, in a sheet. A filter works at once, so the sheet closes with
 * "Klaar" and has nothing to apply.
 *
 * `PageToolbar` has one built in. Keep search outside of it: that stays in view.
 */
export function FilterPanel({ activeCount, children }: {
  /** How many filters narrow the list, part of the button's name. */
  activeCount: number;
  children: ReactNode;
}) {
  const compact = useIsCompact();
  const [open, setOpen] = useState(false);
  if (!compact) return <>{children}</>;
  return (
    <>
      <NlddIconButton
        variant="secondary"
        icon="filter"
        accessibleLabel={activeCount > 0 ? `Filters (${activeCount})` : 'Filters'}
        onClick={() => setOpen(true)}
      />
      <Modal open={open} onClose={() => setOpen(false)} title="Filters" placement="right" dismissText="Klaar">
        <nldd-container gap="16">{children}</nldd-container>
      </Modal>
    </>
  );
}
