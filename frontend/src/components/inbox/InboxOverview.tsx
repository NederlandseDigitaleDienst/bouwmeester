import { useAdminParts } from '@/components/admin/useAdminParts';
import { NlddListItemLink } from '@/components/nldd/NlddLink';
import { EENHEID_PATH } from '@/utils/navigation';
import { formatCurrencyCompact } from '@/utils/format';
import type { DashboardStats } from '@/types';

interface OverviewRowProps {
  to: string;
  icon: string;
  label: string;
  value: string;
}

function OverviewRow({ to, icon, label, value }: OverviewRowProps) {
  return (
    <NlddListItemLink to={to}>
      <nldd-icon-cell icon={icon} color="accent" />
      <nldd-spacer-cell size="20" />
      <nldd-text-cell text={label} />
      <nldd-spacer-cell size="8" />
      <nldd-text-cell width="fit-content" min-width="max-content" text={`**${value}**`} />
      <nldd-spacer-cell size="8" />
      <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
    </NlddListItemLink>
  );
}

const count = (n: number) => n.toLocaleString('nl-NL');

/**
 * What waits for a decision of this person because of their role: a manager
 * divides work and lets people into the team, an administrator also decides on
 * the rest of Beheer. Not there while nothing waits, so most people never see it.
 */
export function InboxDecisions({ withoutUnit, withoutPerson }: {
  /** Open tasks nobody and no eenheid has yet, of the whole organisation. */
  withoutUnit: number;
  /** Open tasks of the eenheid this person leads, without a name on them. */
  withoutPerson: number;
}) {
  const waiting = useAdminParts().parts.filter((part) => part.group === 'beoordelen' && part.count > 0);
  if (withoutUnit + withoutPerson === 0 && waiting.length === 0) return null;
  return (
    <nldd-container gap="12">
      <nldd-title size="display-5" heading-level={2} text="Wacht op jouw besluit" />
      <nldd-list type="navigation" appearance="box-base" accessible-label="Wacht op jouw besluit">
        {withoutPerson > 0 && (
          <OverviewRow to={EENHEID_PATH} icon="users" label="Taken in jouw eenheid zonder verantwoordelijke" value={count(withoutPerson)} />
        )}
        {withoutUnit > 0 && (
          <OverviewRow to={EENHEID_PATH} icon="apartment-building" label="Taken zonder eenheid" value={count(withoutUnit)} />
        )}
        {waiting.map((part) => (
          <OverviewRow key={part.id} to={`/admin?tab=${part.id}`} icon={part.icon} label={part.label} value={count(part.count)} />
        ))}
      </nldd-list>
    </nldd-container>
  );
}

/** The budget this person is responsible for; not there without one. */
export function InboxBudget({ stats, personId }: { stats: DashboardStats | undefined; personId: string | null }) {
  // An amount comes as text, and "0.00" is not nothing to JavaScript.
  const budget = Number(stats?.active_opdracht_budget ?? 0);
  if (!stats || budget <= 0) return null;
  return (
    <nldd-list type="navigation" appearance="box-base" accessible-label="Jouw opdrachten">
      <OverviewRow
        to={`/opdrachten${personId ? `?verantwoordelijke_id=${personId}` : ''}`}
        icon="euro-sign"
        label={stats.begrotingsjaar ? `Jouw actieve budget ${stats.begrotingsjaar}` : 'Jouw actieve budget'}
        value={formatCurrencyCompact(budget)}
      />
    </nldd-list>
  );
}
