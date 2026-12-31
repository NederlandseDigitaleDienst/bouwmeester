import { useCallback, useRef } from 'react';
import { useNlddEvent } from '@/components/nldd/events';
import type { Casus, Startvraag } from '@/types';
import { StilstandRegel } from '@/components/common/StilstandRegel';
import { CasusSoortTags } from './CasusSoorten';
import { kaartjeLabels } from './startvragen';

interface CasusCardProps {
  casus: Casus;
  onClick: () => void;
  /** De startvragen van het initiatief: wie "op het kaartje" staat, komt als tag. */
  vragen?: Startvraag[];
  /** In de koelkast of afgewezen: de fase waar de casus in stond, om te tonen. */
  faseNaam?: string;
}

/**
 * Het casuskaartje. Anders dan een leadkaartje: geen scores en geen volgende
 * actie, wel trekker, de soorten, de antwoorden op de startvragen die op het
 * kaartje horen (instellingen), en hoeveel issues af zijn.
 */
export function CasusCard({ casus, onClick, vragen = [], faseNaam }: CasusCardProps) {
  const ref = useRef<HTMLElement>(null);
  const handleClick = useCallback(() => onClick(), [onClick]);
  useNlddEvent(ref, 'click', handleClick);

  const labels = kaartjeLabels(casus.startvoorwaarden, vragen);

  return (
    <nldd-card ref={ref} button accessible-label={casus.title} data-casus-id={casus.id}>
      <nldd-container gap="6" padding="12">
        <nldd-text size="sm" weight="medium">
          <span>{casus.title}</span>
        </nldd-text>
        {casus.organization && (
          <nldd-text size="xs" color="secondary">
            <span>{casus.organization}</span>
          </nldd-text>
        )}
        {casus.koelkast_sinds && (
          <StilstandRegel
            soort="koelkast"
            door={casus.koelkast_door}
            reden={casus.koelkast_reden}
            verwachtTerug={casus.koelkast_verwacht_terug}
            faseNaam={faseNaam}
          />
        )}
        {casus.afgewezen_sinds && (
          <StilstandRegel soort="afgewezen" door={casus.afgewezen_door} reden={casus.afgewezen_reden} faseNaam={faseNaam} />
        )}
        {(labels.length > 0 || (casus.soorten?.length ?? 0) > 0) && (
          <nldd-container layout="wrap" gap="4">
            {/* Eerst de soorten (tags uit de instellingen), dan de startvoorwaarden. */}
            <CasusSoortTags soorten={casus.soorten} />
            {labels.map((l, i) => (
              <nldd-tag key={`${i}-${l}`} text={l} color="neutral" size="sm" />
            ))}
          </nldd-container>
        )}
        <nldd-container layout="wrap" gap="8" vertical-alignment="center">
          <nldd-container layout="row" width="fit-content" gap="2" vertical-alignment="center">
            <nldd-icon icon="person" size="16" aria-hidden="true" />
            <nldd-text size="xs" color="secondary">
              <span>{casus.trekker_naam ?? 'Geen trekker'}
              {casus.team_count > 1 && ` +${casus.team_count - 1}`}</span>
            </nldd-text>
          </nldd-container>
          <nldd-container layout="row" width="fit-content" gap="2" vertical-alignment="center">
            <nldd-icon icon="check-list" size="16" aria-hidden="true" />
            <nldd-text size="xs" color="secondary">
              <p>{casus.issue_done_count}/{casus.issue_count}</p>
            </nldd-text>
          </nldd-container>
        </nldd-container>
      </nldd-container>
    </nldd-card>
  );
}
