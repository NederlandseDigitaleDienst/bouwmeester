import { NlddListItemLink } from '@/components/nldd/NlddLink';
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
