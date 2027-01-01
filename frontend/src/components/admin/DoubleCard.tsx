import type { ReactNode } from 'react';
import { DingLink } from '@/components/common/DingLink';
import type { ReconciliationItem } from '@/api/reconciliation';
import { Card } from '@/components/common/Card';
import { formatDateShort } from '@/utils/dates';

/** Why the scan thinks so; TOOI's own match gives `afkorting`. */
const REASON: Record<string, string> = {
  afkorting: 'Zelfde afkorting',
  afkorting_ci: 'Zelfde afkorting',
  naam_normalized: 'Zelfde naam',
};

/** Two eenheden that are probably the same one: what was typed in, and what a source has. */
export function DoubleCard({ item, children }: { item: ReconciliationItem; children?: ReactNode }) {
  return (
    <Card>
      <nldd-container gap="16">
        <nldd-container layout="wrap" gap="16" vertical-alignment="center">
          <nldd-container grow width="200px" gap="2">
            <nldd-text size="xs" weight="medium" color="secondary"><p>Zelf ingevoerd</p></nldd-text>
            <DingLink ding={item.handmatige_naam ? { soort: 'eenheid', id: item.handmatige_id } : null} naam={item.handmatige_naam ?? 'Bestaat niet meer'} size="md" />
            {item.handmatige_afkorting && (
              <nldd-text size="sm" color="secondary"><p>{item.handmatige_afkorting}</p></nldd-text>
            )}
          </nldd-container>
          <nldd-icon icon="arrow-right" size="20" color="secondary" />
          <nldd-container grow width="200px" gap="2">
            <nldd-text size="xs" weight="medium" color="secondary">
              <p>{`Uit ${item.kandidaat_bron === 'tooi' ? 'het overheidsregister (TOOI)' : `bron ${item.kandidaat_bron}`}`}</p>
            </nldd-text>
            <DingLink
              ding={item.kandidaat_naam && item.kandidaat_id ? { soort: 'eenheid', id: item.kandidaat_id } : null}
              naam={item.kandidaat_naam ?? 'Bestaat niet meer'}
              size="md"
            />
          </nldd-container>
        </nldd-container>
        <nldd-text size="sm" color="secondary">
          <p>{`${REASON[item.match_reden] ?? item.match_reden} · gevonden op ${formatDateShort(item.created_at)}`}</p>
        </nldd-text>
        {children}
      </nldd-container>
    </Card>
  );
}
