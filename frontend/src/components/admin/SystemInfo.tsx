import { LeesKolom } from '@/components/common/LeesKolom';
import { InstellingenBlok } from '@/components/common/InstellingenBlok';
import { useVersionInfo, useWorkerHealth } from '@/hooks/useAdmin';
import { usePermissions } from '@/hooks/usePermissions';
import { DatabaseRestore } from './DatabaseRestore';
import { MattermostChannelOverviewTable } from './MattermostChannelOverview';
import { SystemSummary } from './SystemSummary';
import { WorkerList } from './WorkerList';
import { falters } from './workerText';

const FRONTEND_GIT_SHA = (import.meta.env.VITE_GIT_SHA ?? '') as string;
const FRONTEND_BUILD_TIME = (import.meta.env.VITE_BUILD_TIME ?? '') as string;

/** Does everything work and is there a backup, then the channels, and the technical part at the bottom. */
export function SystemInfo() {
  const { hasSystemPermission, isSuperAdmin } = usePermissions();
  const config = hasSystemPermission('config:manage');
  return (
    <LeesKolom>
      <nldd-container gap="16">
        <SystemSummary />
        {config && <Faltering />}
      </nldd-container>
      {config && <MattermostChannelOverviewTable />}
      <nldd-container gap="12">
        {config && <AllWorkers />}
        {isSuperAdmin && (
          <InstellingenBlok icon="upload" titel="Terugzetten of wissen" samenvatting="Een back-up terugzetten, of leeg beginnen">
            <DatabaseRestore />
          </InstellingenBlok>
        )}
      </nldd-container>
      {config && <Versions />}
    </LeesKolom>
  );
}

/** Only what needs someone. */
function Faltering() {
  const { data } = useWorkerHealth();
  const broken = data?.workers.filter(falters) ?? [];
  if (broken.length === 0) return null;
  return (
    <nldd-container gap="8">
      <WorkerList workers={broken} label="Wat hapert" boxed />
      <nldd-text size="sm" color="secondary">
        <p>Meestal herstelt dit vanzelf. Blijft het zo, dan staat de oorzaak in de logs van de server.</p>
      </nldd-text>
    </nldd-container>
  );
}

function AllWorkers() {
  const { data } = useWorkerHealth();
  if (!data?.workers.length) return null;
  const off = data.workers.filter((w) => w.health === 'disabled').length;
  return (
    <InstellingenBlok
      icon="refresh"
      titel="Wat er op de achtergrond draait"
      samenvatting={`${data.workers.length} onderdelen${off ? `, waarvan ${off} uit` : ''}`}
      uitleg="Gegevens ophalen, berichten versturen en meelezen in Mattermost."
    >
      <WorkerList workers={data.workers} label="Alles op de achtergrond" />
    </InstellingenBlok>
  );
}

function formatBuildTime(iso: string): string {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('nl-NL', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Amsterdam' });
}

/** The value stands under its label, so it fits on every width. */
function VersionRow({ label, sha, built, repoUrl }: { label: string; sha: string; built: string; repoUrl: string }) {
  const when = formatBuildTime(built);
  return (
    <nldd-list-item>
      <nldd-text-cell min-width="80px" text={label} supporting-text={when ? `Gemaakt op ${when}` : undefined} />
      {sha && (
        <>
          <nldd-spacer-cell size="8" />
          <nldd-cell width="fit-content">
            {repoUrl ? (
              <nldd-link size="sm" href={`${repoUrl}/commit/${sha}`} target="_blank" text={sha} />
            ) : (
              <nldd-text size="sm" color="secondary"><p>{sha}</p></nldd-text>
            )}
          </nldd-cell>
        </>
      )}
    </nldd-list-item>
  );
}

function Versions() {
  const { data, isLoading, error } = useVersionInfo();
  if (isLoading) return null;
  if (error) return <nldd-text size="sm" color="critical"><p>De versie is niet op te halen.</p></nldd-text>;

  const server = { sha: data?.git_sha ?? '', built: data?.build_time ?? '' };
  const screens = { sha: FRONTEND_GIT_SHA, built: FRONTEND_BUILD_TIME };
  const repoUrl = data?.repo_url ?? '';
  if (!server.sha && !screens.sha) return null;
  const differs = server.sha !== screens.sha;

  return (
    <nldd-container gap="8">
      <nldd-title size="display-6"><h2>Versie</h2></nldd-title>
      <nldd-list appearance="box-base" accessible-label="Versie">
        {differs ? (
          <>
            <VersionRow label="Schermen" {...screens} repoUrl={repoUrl} />
            <VersionRow label="Server" {...server} repoUrl={repoUrl} />
          </>
        ) : (
          <VersionRow label="Bouwmeester" {...server} repoUrl={repoUrl} />
        )}
      </nldd-list>
      {differs && (
        <nldd-text size="sm" color="secondary">
          <p>Deze twee verschillen kort terwijl een nieuwe versie live gaat. Ververs de pagina als het zo blijft.</p>
        </nldd-text>
      )}
    </nldd-container>
  );
}
