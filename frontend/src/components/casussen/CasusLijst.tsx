import { useRef } from 'react';
import { cellText } from '@/components/inbox/cellText';
import { useNlddEvent } from '@/components/nldd/events';
import { faseNaam, useCasusFases } from '@/hooks/useCasusFases';
import type { Casus } from '@/types';

function CasusRij({ casus, fase, onOpen }: { casus: Casus; fase: string; onOpen: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onOpen);
  const stand = casus.afgewezen_sinds ? 'Afgewezen' : casus.koelkast_sinds ? 'Koelkast' : fase;
  return (
    <nldd-list-item ref={ref} button>
      <nldd-text-cell
        text={cellText(casus.title)}
        supporting-text={cellText(`${stand} · ${casus.trekker_naam ?? 'Nog geen trekker'}`)}
      />
      <nldd-spacer-cell size="12" />
      <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
    </nldd-list-item>
  );
}

/** De casussen als lijst: op de telefoon de ingang naar één casus. */
export function CasusLijst({ casussen, initiatiefId, onOpen }: {
  casussen: Casus[];
  initiatiefId: string;
  onOpen: (id: string) => void;
}) {
  const fases = useCasusFases(initiatiefId);
  return (
    <nldd-list appearance="box-base" accessible-label="Casussen">
      {casussen.map((c) => (
        <CasusRij key={c.id} casus={c} fase={faseNaam(fases, c.fase)} onOpen={() => onOpen(c.id)} />
      ))}
      <nldd-inline-dialog slot="empty" text="Geen casussen" supporting-text="Een casus begint als lead. Kies een andere casuseigenaar als je er een mist." />
    </nldd-list>
  );
}
