import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { NLDDMenu } from '@nldd/design-system/menu';

import { useNlddEvent } from '@/components/nldd/events';

interface MenuProps {
  /** Het kaartje of de rij van de taak: daar gaat het menu bij open. */
  anker: Element;
  titel: string;
  onClose: () => void;
  onVerwijder: () => void;
}

/**
 * Het menu van een taak, onder de rechtermuisknop. `nldd-menu` regelt plek,
 * toetsenbord en sluiten; hier alleen openen zodra het er staat.
 */
export function TaakContextMenu({ anker, titel, onClose, onVerwijder }: MenuProps) {
  const ref = useRef<HTMLElement>(null);
  const itemRef = useRef<HTMLElement>(null);
  useNlddEvent(itemRef, 'select', onVerwijder);
  useNlddEvent(ref, 'toggle', (e) => {
    if ((e as ToggleEvent).newState === 'closed') onClose();
  });

  useEffect(() => {
    const menu = ref.current as NLDDMenu | null;
    if (!menu) return;
    menu.anchorElement = anker;
    let weg = false;
    // Pas na de eerste render van het element; anders heeft het nog geen inhoud.
    void Promise.resolve(menu.updateComplete).then(() => {
      if (!weg) menu.showPopover?.();
    });
    return () => {
      weg = true;
    };
  }, [anker]);

  return createPortal(
    <nldd-menu ref={ref} accessible-label={`Acties voor ${titel}`}>
      <nldd-menu-item ref={itemRef} text="Taak verwijderen" icon="trash" destructive />
    </nldd-menu>,
    document.body,
  );
}
