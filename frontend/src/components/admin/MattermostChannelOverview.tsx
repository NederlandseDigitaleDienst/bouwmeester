import {
  useMattermostChannelOverview,
  type MattermostChannelOverview as Channel,
} from '@/hooks/useAdmin';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { KANAAL_DOET } from '@/components/mattermost/kanaalDoet';
import { useOpenDing, type DingSoort } from '@/hooks/useOpenDing';
import type { EntityColor } from '@/types';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { timeAgo } from '@/utils/dates';

const SCOPE_PREFIX: Record<Channel['scope_type'], string> = {
  initiatief: 'Initiatief',
  lead: 'Lead',
  casus: 'Casus',
};

function scopeText(channel: Channel): string {
  const label = channel.scope_label ?? '(niet gevonden)';
  return `${SCOPE_PREFIX[channel.scope_type] ?? 'Initiatief'}: ${label}`;
}

function standVan(channel: Channel): { tekst: string; kleur: EntityColor } | null {
  if (channel.disabled_at) return { tekst: 'Uitgeschakeld', kleur: 'rood' };
  return KANAAL_DOET.some(({ key }) => channel[key]) ? null : { tekst: 'Niets actief', kleur: 'coolgray' };
}

export function MattermostChannelOverviewTable() {
  const { open } = useOpenDing();
  const { data, isLoading, error } = useMattermostChannelOverview();

  if (isLoading) {
    return <LoadingSpinner size="sm" padding="16" />;
  }
  if (error) {
    return <nldd-text size="sm" color="critical"><p>De kanalen zijn niet op te halen.</p></nldd-text>;
  }
  if (!data || data.length === 0) {
    return (
      <nldd-container gap="8">
        <nldd-title size="display-5"><h2>Mattermost-kanalen</h2></nldd-title>
        <EmptyState
          icon="message-rectangle-text"
          title="Nog geen kanalen gekoppeld"
          description="Koppel een kanaal bij een lead of een initiatief, dan staat het hier."
        />
      </nldd-container>
    );
  }

  return (
    <nldd-container gap="12">
      <nldd-container gap="4">
        <nldd-title size="display-5"><h2>Mattermost-kanalen</h2></nldd-title>
        <nldd-text size="sm" color="secondary">
          <p>
            Hier leest Bouwmeester mee. Staat er bij een kanaal &quot;nog niets gezien&quot;, dan kwam er sinds het
            koppelen geen bericht binnen.
          </p>
        </nldd-text>
      </nldd-container>
      <Lijst rijen={data} label="Mattermost-kanalen" wat="kanalen">
        {(c) => (
          <LijstRij
            key={c.id}
            titel={`#${c.channel_display_name}`}
            feiten={[
              // Two teams may each have a channel of this name.
              c.team_name,
              scopeText(c),
              ...KANAAL_DOET.filter(({ key }) => !c.disabled_at && c[key]).map(({ label }) => label),
              c.last_seen_post_at ? `Laatste bericht ${timeAgo(c.last_seen_post_at).toLowerCase()}` : 'Nog niets gezien',
            ]}
            status={standVan(c)}
            // The address of a casus needs its initiatief, which is not known here.
            {...(c.scope_label && c.scope_type !== 'casus'
              ? { onOpen: () => open({ soort: c.scope_type as DingSoort, id: c.scope_id }) }
              : {})}
          />
        )}
      </Lijst>
    </nldd-container>
  );
}
