import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

import { ViewToggle } from '@/components/common/ViewToggle';
import { useInitiatiefRollen } from '@/hooks/useInitiatiefRollen';
import type { InitiatiefDetail } from '@/types';
import { InitiatiefMensen } from './InitiatiefMensen';
import { InitiatiefRollen } from './rollen/InitiatiefRollen';
import { rollenNaam } from './rollen/rollenFilter';

type Weergave = 'mensen' | 'rollen';

/**
 * De tab Mensen. Werkt het initiatief met rollen, dan staat de keuze erboven,
 * in woorden. De rollen hebben zelf `?weergave=cirkel` of `lijst`; een rol of
 * persoon in de URL (`?rol=`, `?persoon=`) hoort daar ook bij.
 */
export function MensenEnRollen({ initiatief }: { initiatief: InitiatiefDetail }) {
  const [searchParams, setSearchParams] = useSearchParams();
  if (!initiatief.rollen_enabled) return <InitiatiefMensen initiatief={initiatief} />;

  const persoon = searchParams.has('persoon');
  const rollen = persoon || searchParams.has('rol') || ['cirkel', 'lijst'].includes(searchParams.get('weergave') ?? '');

  return (
    <nldd-container gap="16" sm-gap="12">
      {/* De pagina van één persoon heeft een eigen weg terug. */}
      {!persoon && (
        <ViewToggle<Weergave>
          variant="text"
          value={rollen ? 'rollen' : 'mensen'}
          onChange={(w) => setSearchParams(w === 'rollen' ? { weergave: 'cirkel' } : {})}
          options={[
            { value: 'mensen', label: 'Overzicht' },
            { value: 'rollen', label: rollenNaam(initiatief.naam) },
          ]}
          accessibleLabel="Weergave van de mensen"
        />
      )}
      {rollen ? <InitiatiefRollen initiatief={initiatief} /> : <MensenMetRollen initiatief={initiatief} onKies={(id) => setSearchParams({ persoon: id })} />}
    </nldd-container>
  );
}

/** De mensen met hun rollen eronder; in het menu van een rij staat wat iemand hier draagt. */
function MensenMetRollen({ initiatief, onKies }: { initiatief: InitiatiefDetail; onKies: (personId: string) => void }) {
  const { data: rollen } = useInitiatiefRollen(initiatief.id);
  const perPersoon = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const r of rollen ?? []) {
      if (r.vervuller && r.status === 'belegd') m.set(r.vervuller.id, [...(m.get(r.vervuller.id) ?? []), r.naam]);
    }
    return m;
  }, [rollen]);
  return <InitiatiefMensen initiatief={initiatief} perPersoon={{ rollen: perPersoon, onKies }} />;
}
