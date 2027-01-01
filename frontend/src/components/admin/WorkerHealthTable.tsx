import { useIsPhone } from '@/hooks/useMediaQuery';
import { useWorkerHealth, type WorkerHealth, type WorkerHeartbeat } from '@/hooks/useAdmin';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';

const LOOP_LABELS: Record<string, string> = {
  parlementair: 'Kamerstukken uit de Tweede en Eerste Kamer',
  tkconv: 'Kamerstukken (tkconv)',
  bekendmakingen: 'Officiële bekendmakingen',
  nieuws: 'Nieuws (vakpers)',
  debat_tijdlijn: 'Debatten: tijdlijn',
  debat_vragen: 'Debatten: vragen herkennen',
  debat_aankondiging: 'Debatten: aankondigingen',
  debat_stemmingen: 'Debatten: stemmingen',
  debat_cleanup: 'Debatten: opruimen',
  casus_kanaal: 'Mattermost: voortgang van casussen',
  weekbericht: 'Mattermost: weekbericht over leads',
  mattermost_websocket: 'Mattermost: meelezen en koppelen',
  opdracht_task: 'Opdracht-taken (deadlines, budget)',
  fcc_sync: 'Opdrachten uit FCC',
  mattermost_retry: 'Mattermost: opnieuw proberen na storing van het taalmodel',
  syncs: 'Gegevens van buiten: organisaties, Kamerleden, kabinet',
  worker_singleton: 'Bewaking dat alles één keer draait',
};

function formatAge(seconds: number | null): string {
  if (seconds === null) return '–';
  if (seconds < 90) return `${Math.round(seconds)}s geleden`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min geleden`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} uur geleden`;
  return `${Math.round(seconds / 86400)} dagen geleden`;
}

const HEALTH_CONFIG: Record<WorkerHealth, { icon: string; color: 'success' | 'warning' | 'critical' | 'neutral'; label: string }> = {
  healthy: { icon: 'check-mark-circle', color: 'success', label: 'Draait' },
  stale: { icon: 'exclamation-triangle', color: 'warning', label: 'Vertraagd' },
  down: { icon: 'dismiss-circle', color: 'critical', label: 'Niet actief' },
  disabled: { icon: 'minus-circle', color: 'neutral', label: 'Uitgeschakeld' },
};

function HealthBadge({ health, one_shot = false }: { health: WorkerHealth; one_shot?: boolean }) {
  const { icon, color, label } = HEALTH_CONFIG[health];
  // Een lock "draait" niet, die is gehouden.
  return (
    <nldd-tag
      text={health === 'healthy' && one_shot ? 'Actief' : label}
      icon={icon}
      color={color}
      size="sm"
    />
  );
}

/** When a loop last ticked; a one-shot ticks once by design, so there it says since when. */
function tickText(worker: WorkerHeartbeat): string {
  if (worker.seconds_since_last_tick === null) return 'Nooit gestart';
  const age = formatAge(worker.seconds_since_last_tick);
  return worker.one_shot ? `sinds ${age.replace(/ geleden$/, '')}` : age;
}

/** Phone: the same loop as a list row. */
function WorkerListRow({ worker }: { worker: WorkerHeartbeat }) {
  return (
    <nldd-list-item>
      <nldd-text-cell
        text={LOOP_LABELS[worker.loop_name] ?? worker.loop_name}
        supporting-text={[tickText(worker), worker.detail].filter(Boolean).join(' · ')}
      />
      <nldd-spacer-cell size="8" />
      <nldd-cell width="fit-content">
        <HealthBadge health={worker.health} one_shot={worker.one_shot} />
      </nldd-cell>
    </nldd-list-item>
  );
}

function WorkerRow({ worker }: { worker: WorkerHeartbeat }) {
  const label = LOOP_LABELS[worker.loop_name] ?? worker.loop_name;
  const age = formatAge(worker.seconds_since_last_tick);
  return (
    <nldd-table-row>
      <nldd-title-cell text={label} supporting-text={worker.loop_name} />
      <nldd-cell width="full">
        <HealthBadge health={worker.health} one_shot={worker.one_shot} />
      </nldd-cell>
      {/* Een one-shot tickt per ontwerp maar één keer, dus de leeftijd is
          "sinds wanneer", niet een achterstallige hartslag. */}
      <nldd-text-cell
        text={
          worker.one_shot && worker.seconds_since_last_tick !== null
            ? `sinds ${age.replace(/ geleden$/, '')}`
            : age
        }
        hide-below="md"
      />
      <nldd-text-cell
        text={worker.status === 'never_started' ? 'Nooit gestart' : worker.status}
        color={worker.status === 'never_started' ? 'critical' : 'secondary'}
        supporting-text={worker.detail ?? undefined}
        hide-below="lg"
      />
    </nldd-table-row>
  );
}

export function WorkerHealthTable() {
  const { data, isLoading, error } = useWorkerHealth();
  const isPhone = useIsPhone();

  if (isLoading) {
    return <LoadingSpinner size="sm" padding="16" />;
  }
  if (error) {
    return (
      <nldd-text size="sm" color="critical"><p>De status van de achtergrondprocessen is niet op te halen.</p></nldd-text>
    );
  }
  if (!data || data.workers.length === 0) {
    return (
      <nldd-text size="sm" color="secondary"><p>Geen achtergrondprocessen bekend.</p></nldd-text>
    );
  }

  const downWorkers = data.workers.filter((w) => w.health === 'down');

  return (
    <nldd-container gap="12">
      <nldd-container gap="4">
        <nldd-title size="display-5"><h2>Achtergrondprocessen</h2></nldd-title>
        <nldd-text size="sm" color="secondary">
          <p>
            Dit werk loopt op de achtergrond: gegevens ophalen, berichten versturen en meelezen in Mattermost. Elk proces meldt zich hier geregeld.
          </p>
        </nldd-text>
      </nldd-container>

      {downWorkers.length > 0 ? (
        <nldd-banner
          variant="critical"
          size="sm"
          text={downWorkers.length === 1 ? '1 proces draait niet' : `${downWorkers.length} processen draaien niet`}
          supporting-text="Wat ze doen, werkt nu mogelijk niet. De oorzaak staat in de logs van de server."
        />
      ) : null}

      {isPhone ? (
        <nldd-list appearance="box-base" accessible-label="Status achtergrondprocessen">
          {data.workers.map((w) => (
            <WorkerListRow key={w.loop_name} worker={w} />
          ))}
        </nldd-list>
      ) : (
        <nldd-table
          columns="minmax(200px,1fr) 140px 160px minmax(160px,1fr)"
          sm-columns="1fr 140px"
          md-columns="1fr 140px 160px"
          accessible-label="Status achtergrondprocessen"
        >
          <nldd-table-row slot="header">
            <nldd-text-cell text="Proces" />
            <nldd-text-cell text="Status" />
            <nldd-text-cell text="Laatst gemeld" hide-below="md" />
            <nldd-text-cell text="Toelichting" hide-below="lg" />
          </nldd-table-row>
          {data.workers.map((w) => (
            <WorkerRow key={w.loop_name} worker={w} />
          ))}
          <div slot="empty">
            <EmptyState icon="inbox" title="Geen achtergrondprocessen bekend" />
          </div>
        </nldd-table>
      )}

      <nldd-text size="xs" color="secondary">
        <p>Tijd op de server: {new Date(data.server_now).toLocaleString('nl-NL')}. Ververst elke 15 seconden.</p>
      </nldd-text>
    </nldd-container>
  );
}
