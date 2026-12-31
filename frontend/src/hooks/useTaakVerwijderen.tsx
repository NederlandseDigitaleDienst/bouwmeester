import { useCallback, useState, type MouseEvent as ReactMouseEvent } from 'react';

import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { TaakContextMenu } from '@/components/tasks/TaakContextMenu';
import { useDeleteTask } from '@/hooks/useTasks';

interface Taak {
  id: string;
  title: string;
  /**
   * Hoeveel subtaken er mee weggaan. Alleen een taak aan een node kan ze
   * hebben; in een casus zijn er geen, dan blijft dit leeg.
   */
  subtaken?: number;
}

/** Wat er met de taak mee verdwijnt; subtaken alleen als ze er zijn. */
function watErMeeGaat(subtaken = 0): string {
  if (subtaken === 0) return 'met opmerkingen en bijlagen';
  return `met ${subtaken === 1 ? '1 subtaak' : `${subtaken} subtaken`}, opmerkingen en bijlagen`;
}

interface MenuStand {
  anker: Element;
  taak: Taak;
}

/**
 * Een taak verwijderen via de rechtermuisknop, met een bevestiging ervoor.
 *
 * Geeft drie dingen terug:
 * - `openMenu(event, taak)`: hang aan `onContextMenu` van een taak. Opent een
 *   klein menu bij die taak met "Taak verwijderen".
 * - `vraagBevestiging(taak)`: voor een prullenbakknop; slaat het menu over en
 *   vraagt meteen om bevestiging.
 * - `element`: het menu en het bevestigingsvenster; render dit één keer in
 *   de component die de hook gebruikt.
 *
 * Met het toetsenbord werkt het ook: de contextmenutoets of Shift+F10 op een
 * taak met focus geeft dezelfde `contextmenu`-gebeurtenis.
 *
 * `onVerwijderd` draait na een gelukte verwijdering, bijvoorbeeld om het
 * detail van die taak te sluiten.
 */
export function useTaakVerwijderen({ onVerwijderd }: { onVerwijderd?: (id: string) => void } = {}) {
  const deleteTask = useDeleteTask();
  const [menu, setMenu] = useState<MenuStand | null>(null);
  const [bevestig, setBevestig] = useState<Taak | null>(null);

  const openMenu = useCallback((e: ReactMouseEvent, taak: Taak) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ anker: e.currentTarget, taak });
  }, []);

  const vraagBevestiging = useCallback((taak: Taak) => setBevestig(taak), []);

  const verwijder = async () => {
    if (!bevestig) return;
    try {
      await deleteTask.mutateAsync(bevestig.id);
      setBevestig(null);
      onVerwijderd?.(bevestig.id);
    } catch {
      // toast is al getoond; het venster blijft open
    }
  };

  const element = (
    <>
      {menu && (
        <TaakContextMenu
          key={menu.taak.id}
          anker={menu.anker}
          titel={menu.taak.title}
          onClose={() => setMenu(null)}
          onVerwijder={() => {
            setBevestig(menu.taak);
            setMenu(null);
          }}
        />
      )}
      <ConfirmDialog
        open={!!bevestig}
        onClose={() => setBevestig(null)}
        onConfirm={verwijder}
        title="Taak verwijderen"
        confirmLabel="Verwijder taak"
        cancelLabel="Behoud taak"
        variant="danger"
        loading={deleteTask.isPending}
      >
        {`"${bevestig?.title ?? ''}" wordt definitief verwijderd, ${watErMeeGaat(bevestig?.subtaken)}.`}
      </ConfirmDialog>
    </>
  );

  return { openMenu, vraagBevestiging, element };
}

