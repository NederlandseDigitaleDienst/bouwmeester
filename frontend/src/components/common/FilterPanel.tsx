import { useState, type ReactNode } from 'react';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { Modal } from './Modal';

/**
 * The filters of a list. In place on a wide screen; on a phone behind one
 * Filters button, in a sheet. A filter works at once, so the sheet closes with
 * "Klaar" and has nothing to apply.
 *
 * Keep search outside of it: that stays in view.
 */
export function FilterPanel({ activeCount, children }: {
  /** How many filters narrow the list, shown on the button. */
  activeCount: number;
  children: ReactNode;
}) {
  const phone = useIsPhone();
  const [open, setOpen] = useState(false);
  if (!phone) return <>{children}</>;
  return (
    <>
      <NlddButton
        variant="secondary"
        startIcon="filter"
        text={activeCount > 0 ? `Filters (${activeCount})` : 'Filters'}
        onClick={() => setOpen(true)}
      />
      <Modal open={open} onClose={() => setOpen(false)} title="Filters" placement="right" dismissText="Klaar">
        <nldd-container gap="16">{children}</nldd-container>
      </Modal>
    </>
  );
}
