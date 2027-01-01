import { useState } from 'react';

import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useLeadDetail } from '@/contexts/LeadDetailContext';
import { useCasus } from '@/hooks/useCasussen';
import { useCasusFases } from '@/hooks/useCasusFases';
import { leadColumnTagColor } from '@/components/leads/stageColors';
import { CasusInfo } from './CasusInfo';
import { CasusSoortTags } from './CasusSoorten';
import { InitiatiefBacklog } from './InitiatiefBacklog';

interface Props {
  casusId: string;
  initiatiefId: string;
  /** Waar de filters van het werk komen: in de kop van de tab Casussen. */
  filterPlek?: HTMLElement | null;
}

/**
 * Eén casus, inline op de tab Casussen: een kop met fase, trekker en team,
 * en daaronder het werk in hetzelfde formaat als de backlog (issues met hun
 * kanban), beperkt tot deze casus.
 *
 * De casusgegevens (fase, soorten, team, startvoorwaarden, herkomst) staan
 * achter Casusgegevens rechts in de kop, in hetzelfde venster als een lead of
 * een taak.
 */
export function CasusOverzicht({ casusId, initiatiefId, filterPlek }: Props) {
  const { data: casus, isLoading, isError } = useCasus(casusId);
  const fases = useCasusFases(initiatiefId);
  const fase = fases.find((f) => f.id === casus?.fase);
  const { openLeadDetail } = useLeadDetail();
  const { currentPerson } = useCurrentPerson();
  const [gegevensOpen, setGegevensOpen] = useState(false);

  if (isLoading) return <LoadingSpinner padding="32" />;
  if (isError || !casus) {
    return <EmptyState title="Casus niet gevonden" description="Kies een andere casus." />;
  }

  return (
    <nldd-container gap="8">
      <nldd-box background="base">
        <nldd-container gap="8" padding="16">
          {/* Past de naam er met 240px niet naast, dan gaan de knoppen eronder. */}
          <nldd-container layout="wrap" gap="12" vertical-alignment="center">
            <nldd-container grow width="240px">
              <nldd-title size="display-4">
                <h3>{casus.title}</h3>
              </nldd-title>
            </nldd-container>
            <nldd-container layout="row" width="fit-content" gap="8">
              <NlddButton variant="secondary" size="sm" startIcon="info" onClick={() => setGegevensOpen(true)} text="Casusgegevens" />
              <NlddButton variant="neutral-transparent" size="sm" endIcon="arrow-right" onClick={() => openLeadDetail(casus.lead_id)} text="Lead" />
            </nldd-container>
          </nldd-container>
          <nldd-container layout="wrap" gap="12" vertical-alignment="center">
            {fase ? (
              <nldd-tag text={fase.naam} color={leadColumnTagColor(fase.kleur)} size="sm" {...(fase.omschrijving ? { title: fase.omschrijving } : {})} />
            ) : (
              <nldd-tag text={casus.fase} color="neutral" size="sm" />
            )}
            {casus.koelkast_sinds && <nldd-tag text="Koelkast" color="hemelblauw" size="sm" />}
            {casus.afgewezen_sinds && <nldd-tag text="Afgewezen" color="critical" size="sm" />}
            <CasusSoortTags soorten={casus.soorten} />
            <nldd-text size="sm" color="secondary">
              <p>{casus.trekker_naam ? `Trekker: ${casus.trekker_naam}` : 'Nog geen trekker'}
              {casus.team_count > 1 ? ` · ${casus.team_count - 1} teamleden` : ''}</p>
            </nldd-text>
          </nldd-container>
        </nldd-container>
      </nldd-box>
      {gegevensOpen && <CasusInfo casus={casus} onClose={() => setGegevensOpen(false)} />}
      <InitiatiefBacklog
        initiatiefId={initiatiefId}
        vasteCasusId={casus.id}
        filterPlek={filterPlek}
        isTrekker={casus.team.some((lid) => lid.rol === 'trekker' && lid.person_id === currentPerson?.id)}
      />
    </nldd-container>
  );
}
