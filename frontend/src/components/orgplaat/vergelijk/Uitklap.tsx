import { useState, type ReactNode } from 'react';
import { NlddListItemButton } from '@/components/nldd/NlddLink';

/** A section that starts closed: good to know, nothing to do. */
export function Uitklap({ titel, uitleg, children }: { titel: string; uitleg: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <nldd-container gap="12">
      <nldd-list dividers="never" accessible-label={titel}>
        <NlddListItemButton expanded={open} onClick={() => setOpen((v) => !v)}>
          <nldd-icon-cell icon="chevron-right" size="16" disclosure />
          <nldd-spacer-cell size="8" />
          <nldd-title-cell text={titel} size="display-6" heading-level={2} supporting-text={uitleg} />
        </NlddListItemButton>
      </nldd-list>
      {open && children}
    </nldd-container>
  );
}
