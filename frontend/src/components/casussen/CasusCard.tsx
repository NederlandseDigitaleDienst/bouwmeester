import { useCallback, useRef } from 'react';
import { useNlddEvent } from '@/components/nldd/events';
import type { Casus, Startvraag } from '@/types';
import { CasusSoortTags } from './CasusSoorten';
import { kaartjeLabels } from './startvragen';
import { formatDateShort, isOverdue } from '@/utils/dates';

interface CasusCardProps {
  casus: Casus;
  onClick: () => void;
  /** De startvragen van het initiatief: wie "op het kaartje" staat, komt als tag. */
  vragen?: Startvraag[];
  /** In de koelkast: de fase waar de casus in stond, om te tonen. */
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
    <nldd-card ref={ref} button accessible-label={casus.title}>
      <nldd-container gap="6" padding="12">
        <nldd-text size="sm" weight="medium" className="line-clamp-2">
          <span>{casus.title}</span>
        </nldd-text>
        {casus.organization && (
          <nldd-text size="xs" color="secondary" className="truncate">
            <span>{casus.organization}</span>
          </nldd-text>
        )}
        {casus.koelkast_sinds && <KoelkastRegel casus={casus} faseNaam={faseNaam} />}
        {(labels.length > 0 || (casus.soorten?.length ?? 0) > 0) && (
          <nldd-container layout="wrap" gap="4">
            {/* Eerst de soorten (tags uit de instellingen), dan de startvoorwaarden. */}
            <CasusSoortTags soorten={casus.soorten} />
            {labels.map((l, i) => (
              <nldd-tag key={`${i}-${l}`} text={l} color="neutral" size="sm" />
            ))}
          </nldd-container>
        )}
        <nldd-container layout="row" gap="8" vertical-alignment="center">
          <div className="hug hug-gap-2 hug-truncate">
            <nldd-icon icon="person" size="16" aria-hidden="true" />
            <nldd-text size="xs" color="secondary">
              <span>{casus.trekker_naam ?? 'Geen trekker'}
              {casus.team_count > 1 && ` +${casus.team_count - 1}`}</span>
            </nldd-text>
          </div>
          <div className="hug hug-gap-2">
            <nldd-icon icon="check-list" size="16" aria-hidden="true" />
            <nldd-text size="xs" color="secondary" style={{ fontVariantNumeric: 'tabular-nums' }}>
              <p>{casus.issue_done_count}/{casus.issue_count}</p>
            </nldd-text>
          </div>
        </nldd-container>
      </nldd-container>
    </nldd-card>
  );
}

/**
 * Waarom de casus in de koelkast staat en wanneer hij er naar verwachting
 * uit komt. Is die datum voorbij, dan zegt het kaartje dat: tijd om te
 * kijken of hij eruit kan of een nieuwe datum krijgt.
 */
function KoelkastRegel({ casus, faseNaam }: { casus: Casus; faseNaam?: string }) {
  const terug = casus.koelkast_verwacht_terug;
  const verlopen = !!terug && isOverdue(terug);
  return (
    <nldd-container gap="4">
      {casus.koelkast_reden && (
        <nldd-text size="xs" className="line-clamp-2">
          <span>{casus.koelkast_reden}</span>
        </nldd-text>
      )}
      <nldd-container layout="wrap" gap="4" vertical-alignment="center">
        {terug && (
          <nldd-tag
            text={verlopen ? `Terug verwacht ${formatDateShort(terug)}, voorbij` : `Terug verwacht ${formatDateShort(terug)}`}
            color={verlopen ? 'warning' : 'neutral'}
            size="sm"
          />
        )}
        {faseNaam && <nldd-tag text={`Fase: ${faseNaam}`} color="neutral" size="sm" />}
      </nldd-container>
    </nldd-container>
  );
}
