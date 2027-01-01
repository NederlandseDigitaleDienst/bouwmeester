import type { ReactNode } from 'react';
import { useVersionInfo } from '@/hooks/useAdmin';
import { MattermostChannelOverviewTable } from './MattermostChannelOverview';
import { WorkerHealthTable } from './WorkerHealthTable';
import { usePermissions } from '@/hooks/usePermissions';
import { DatabaseBackup } from './DatabaseBackup';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';
import { PageToolbar } from '@/components/common/PageToolbar';
import { useUrlSheet } from '@/hooks/useUrlSheet';

const FRONTEND_GIT_SHA = (import.meta.env.VITE_GIT_SHA ?? '') as string;
const FRONTEND_BUILD_TIME = (import.meta.env.VITE_BUILD_TIME ?? '') as string;

function formatBuildTime(iso: string): string {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('nl-NL', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Europe/Amsterdam',
  });
}

function CommitLink({ sha, repoUrl }: { sha: string; repoUrl: string }) {
  if (!sha) return <nldd-text color="secondary"><p>–</p></nldd-text>;
  if (!repoUrl) return <nldd-text><p>{sha}</p></nldd-text>;
  return (
    <nldd-link href={`${repoUrl}/commit/${sha}`} target="_blank" end-icon="square-arrow-right-top" text={sha} />
  );
}

/** One label/value row of the version info. */
function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nldd-list-item>
      <nldd-text-cell text={label} />
      <nldd-spacer-cell size="12" />
      <nldd-cell width="fit-content" max-width="60%">
        <nldd-text size="sm" color="secondary" horizontal-alignment="right"><span>{children}</span></nldd-text>
      </nldd-cell>
    </nldd-list-item>
  );
}

/** Versions, processes and channels, with the database behind the three dots. */
export function SystemInfo() {
  const { hasSystemPermission } = usePermissions();
  const sheet = useUrlSheet();
  const mayBackup = hasSystemPermission('database:backup');
  // Who may only make a backup gets that, without a screen around it.
  if (!hasSystemPermission('config:manage')) return mayBackup ? <DatabaseBackup /> : null;

  const open = mayBackup && sheet.params.get('toon') === 'database';
  return (
    <nldd-container gap="16">
      {mayBackup && (
        <PageToolbar actions={[{ text: 'Database', icon: 'database', onSelect: () => sheet.push('toon', 'database') }]} />
      )}
      <Status />
      <Modal open={open} onClose={() => sheet.close('toon')} title="Database" placement="right" size="md" largeTitle>
        {open && <DatabaseBackup />}
      </Modal>
    </nldd-container>
  );
}

function Status() {
  const { data, isLoading, error } = useVersionInfo();

  if (isLoading) return <LoadingSpinner padding="32" />;

  if (error) {
    return <nldd-text size="sm" color="critical"><p>Kon versie-informatie niet ophalen.</p></nldd-text>;
  }

  const backendSha = data?.git_sha || '';
  const backendBuildTime = data?.build_time || '';
  const repoUrl = data?.repo_url || '';
  const hasAny = backendSha || backendBuildTime || FRONTEND_GIT_SHA || FRONTEND_BUILD_TIME;
  const drift = backendSha && FRONTEND_GIT_SHA && backendSha !== FRONTEND_GIT_SHA;

  return (
    <nldd-container max-width="720px" gap="32">
      {!hasAny ? (
        <nldd-banner
          variant="neutral"
          size="sm"
          text="Geen versie-informatie beschikbaar"
          supporting-text="In lokale dev-builds zijn de build-args niet gezet; ze worden alleen door de CI-build gevuld."
        />
      ) : (
        <nldd-container gap="16">
          {drift ? (
            <nldd-banner
              variant="warning"
              text="Backend en frontend draaien op verschillende commits"
              supporting-text="Dit kan tijdelijk voorkomen tijdens een deploy, maar mag niet blijvend zijn."
            />
          ) : null}

          <nldd-list type="form" appearance="box-base" accessible-label="Versies">
            <InfoRow label="Backend-commit"><CommitLink sha={backendSha} repoUrl={repoUrl} /></InfoRow>
            <InfoRow label="Backend gebouwd">{formatBuildTime(backendBuildTime)}</InfoRow>
            <InfoRow label="Frontend-commit"><CommitLink sha={FRONTEND_GIT_SHA} repoUrl={repoUrl} /></InfoRow>
            <InfoRow label="Frontend gebouwd">{formatBuildTime(FRONTEND_BUILD_TIME)}</InfoRow>
          </nldd-list>
        </nldd-container>
      )}

      <WorkerHealthTable />

      <MattermostChannelOverviewTable />
    </nldd-container>
  );
}
