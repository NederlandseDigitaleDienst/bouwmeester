import { NlddListItemLink } from '@/components/nldd/NlddLink';
import { formatCurrencyCompact } from '@/utils/format';
import type { DashboardStats } from '@/types';

interface InboxOverviewProps {
  stats: DashboardStats | undefined;
  loading: boolean;
  personId: string | null;
  /** Tasks without an owner in the unit this person manages; 0 hides the row. */
  unassignedCount: number;
}

interface OverviewRowProps {
  to: string;
  icon: string;
  label: string;
  /** Undefined while there is no number to show. */
  value: string | undefined;
  loading: boolean;
  critical?: boolean;
}

function OverviewRow({ to, icon, label, value, loading, critical }: OverviewRowProps) {
  return (
    <NlddListItemLink to={to}>
      <nldd-cell>
        <nldd-icon icon={icon} size="32" tile color={critical ? 'critical' : 'accent'} aria-hidden="true" />
      </nldd-cell>
      <nldd-spacer-cell size="12" />
      <nldd-text-cell text={label} />
      <nldd-spacer-cell size="8" />
      {value === undefined && loading ? (
        <nldd-cell>
          <nldd-activity-indicator size="20" text={`${label} laden`} />
        </nldd-cell>
      ) : (
        <nldd-text-cell
          width="fit-content"
          text={value === undefined ? '-' : `**${value}**`}
          {...(critical ? { color: 'critical' as const } : {})}
        />
      )}
      <nldd-spacer-cell size="8" />
      <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
    </NlddListItemLink>
  );
}

const count = (n: number | undefined) => n?.toLocaleString('nl-NL');

/**
 * The numbers at the top of the inbox, each a link to what it counts.
 *
 * One list rather than a card per number: on a phone four cards filled the
 * whole screen and pushed the notifications, which is what the page is for,
 * below the fold.
 */
export function InboxOverview({ stats, loading, personId, unassignedCount }: InboxOverviewProps) {
  const budget = stats?.active_opdracht_budget;
  return (
    <nldd-list type="navigation" appearance="box-base" accessible-label="Overzicht">
      <OverviewRow
        to="/tasks?toon=open"
        icon="check-list"
        label="Open taken"
        value={count(stats?.open_task_count)}
        loading={loading}
      />
      <OverviewRow
        to="/tasks?toon=te-laat"
        icon="clock"
        label="Achterstallig"
        value={count(stats?.overdue_task_count)}
        loading={loading}
        critical={!!stats && stats.overdue_task_count > 0}
      />
      {unassignedCount > 0 && (
        <OverviewRow
          to="/eenheid-overzicht"
          icon="users"
          label="Onverdeeld in jouw eenheid"
          value={count(unassignedCount)}
          loading={false}
        />
      )}
      <OverviewRow
        to={`/opdrachten${personId ? `?verantwoordelijke_id=${personId}` : ''}`}
        icon="euro-sign"
        label={stats?.begrotingsjaar ? `Actief budget ${stats.begrotingsjaar}` : 'Actief budget'}
        value={budget != null ? formatCurrencyCompact(budget) : undefined}
        loading={loading}
      />
      <OverviewRow
        to="/corpus"
        icon="network-structure"
        label="Corpus nodes"
        value={count(stats?.corpus_node_count)}
        loading={loading}
      />
    </nldd-list>
  );
}
