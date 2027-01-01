import { useIsPhone } from '@/hooks/useMediaQuery';
import {
  useMattermostChannelOverview,
  type MattermostChannelOverview as Channel,
} from '@/hooks/useAdmin';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';

function formatRelative(iso: string | null): string {
  if (!iso) return 'nog niets gezien';
  const ms = Date.now() - new Date(iso).getTime();
  if (ms < 60_000) return `${Math.round(ms / 1000)}s geleden`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min geleden`;
  if (ms < 86_400_000) return `${Math.round(ms / 3_600_000)} uur geleden`;
  return `${Math.round(ms / 86_400_000)} dagen geleden`;
}

const SCOPE_PREFIX: Record<Channel['scope_type'], string> = {
  initiatief: 'Initiatief',
  lead: 'Lead',
  casus: 'Casus',
};

function scopeText(channel: Channel): string {
  const label = channel.scope_label ?? '(niet gevonden)';
  return `${SCOPE_PREFIX[channel.scope_type] ?? 'Initiatief'}: ${label}`;
}

/** De schakelaars van een koppeling, in de volgorde van de kaart.
 *
 * De tekst is korter dan het label op de checkbox ("Kamerstuk-alerts"
 * wordt "Kamerstukken"), want ze moeten naast elkaar passen in deze
 * kolom. Elke schakelaar krijgt een eigen tag in plaats van één
 * samengestelde regel: met drie of vier actieve schakelaars liep die
 * regel de kolom uit. "Voortgang" staat alleen bij een casus aan.
 */
const MODES = [
  { key: 'auto_note_enabled', text: 'Notities' },
  { key: 'suggest_leads_enabled', text: 'Leads' },
  { key: 'standup_enabled', text: 'Stand-up' },
  { key: 'parlementaire_alerts_enabled', text: 'Kamerstukken' },
  { key: 'nieuws_alerts_enabled', text: 'Nieuws' },
  { key: 'casus_updates_enabled', text: 'Voortgang' },
  { key: 'bekendmakingen_alerts_enabled', text: 'Bekendmakingen' },
] as const satisfies ReadonlyArray<{ key: keyof Channel; text: string }>;

function modeCell(channel: Channel) {
  if (channel.disabled_at) {
    return <nldd-tag text="Uitgeschakeld" icon="dismiss-circle" color="critical" size="sm" />;
  }
  const actief = MODES.filter((mode) => channel[mode.key]);
  if (actief.length === 0) {
    return <nldd-tag text="Niets actief" icon="minus-circle" color="neutral" size="sm" />;
  }
  return (
    <nldd-container layout="wrap" gap="4" width="full" vertical-alignment="center">
      {actief.map((mode) => (
        <nldd-tag key={mode.key} text={mode.text} color="success" size="sm" />
      ))}
    </nldd-container>
  );
}

function ChannelRow({ channel }: { channel: Channel }) {
  return (
    <nldd-table-row>
      {/* Het team erbij, want twee kanalen in verschillende teams mogen
          dezelfde naam dragen en dit overzicht zet ze onder elkaar.
          Zonder die regel is niet te zien welke rij welk kanaal is. */}
      <nldd-title-cell
        text={`#${channel.channel_display_name}`}
        supporting-text={
          channel.team_name ? `${channel.channel_name} · ${channel.team_name}` : channel.channel_name
        }
      />
      <nldd-text-cell text={scopeText(channel)} />
      <nldd-cell width="full">{modeCell(channel)}</nldd-cell>
      <nldd-text-cell text={formatRelative(channel.last_seen_post_at)} color="secondary" hide-below="md" />
    </nldd-table-row>
  );
}

/** Phone: the same channel as a list row, with its switches under the name. */
function ChannelListRow({ channel }: { channel: Channel }) {
  return (
    <nldd-list-item>
      <nldd-cell width="full">
        <nldd-container gap="6" padding-block="8">
          <nldd-text><p>{`#${channel.channel_display_name}`}</p></nldd-text>
          <nldd-text size="sm" color="secondary">
            <p>{[channel.team_name, scopeText(channel), formatRelative(channel.last_seen_post_at)].filter(Boolean).join(' · ')}</p>
          </nldd-text>
          {modeCell(channel)}
        </nldd-container>
      </nldd-cell>
    </nldd-list-item>
  );
}

export function MattermostChannelOverviewTable() {
  const isPhone = useIsPhone();
  const { data, isLoading, error } = useMattermostChannelOverview();

  if (isLoading) {
    return <LoadingSpinner size="sm" padding="16" />;
  }
  if (error) {
    return <nldd-text size="sm" color="critical"><p>Kon kanaaloverzicht niet ophalen.</p></nldd-text>;
  }
  if (!data || data.length === 0) {
    return (
      <nldd-container gap="8">
        <nldd-title size="display-4"><h3>Mattermost-kanalen</h3></nldd-title>
        <EmptyState
          icon="message-rectangle-text"
          title="Nog geen kanalen gekoppeld"
          description="Koppel er eentje vanuit een lead of initiatief om hier een overzicht te zien."
        />
      </nldd-container>
    );
  }

  return (
    <nldd-container gap="12">
      <nldd-container gap="4">
        <nldd-title size="display-4"><h3>Mattermost-kanalen</h3></nldd-title>
        <nldd-text size="sm" color="secondary">
          <p>
            Gekoppelde kanalen waar de bot meeleest. &quot;Laatste post&quot; is de meest recente
            verwerkte post; ontbreekt deze, dan is er sinds de koppeling niets binnengekomen, of de
            websocket loopt niet.
          </p>
        </nldd-text>
      </nldd-container>
      {isPhone ? (
        <nldd-list appearance="box-base" accessible-label="Mattermost-kanalen">
          {data.map((c) => (
            <ChannelListRow key={c.id} channel={c} />
          ))}
        </nldd-list>
      ) : (
        <nldd-table
          columns="minmax(200px,1fr) minmax(160px,1fr) minmax(200px,240px) 140px"
          accessible-label="Mattermost-kanalen"
        >
          <nldd-table-row slot="header">
            <nldd-text-cell text="Kanaal" />
            <nldd-text-cell text="Gekoppeld aan" />
            <nldd-text-cell text="Modus" />
            <nldd-text-cell text="Laatste post" />
          </nldd-table-row>
          {data.map((c) => (
            <ChannelRow key={c.id} channel={c} />
          ))}
          <div slot="empty">
            <EmptyState icon="message-rectangle-text" title="Nog geen kanalen gekoppeld" />
          </div>
        </nldd-table>
      )}
    </nldd-container>
  );
}
