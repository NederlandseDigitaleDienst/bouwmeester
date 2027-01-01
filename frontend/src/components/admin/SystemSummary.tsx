import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddListItemLink } from '@/components/nldd/NlddLink';
import { useWorkerHealth } from '@/hooks/useAdmin';
import { useBackup } from '@/hooks/useBackup';
import { usePermissions } from '@/hooks/usePermissions';
import { falters } from './workerText';

function useSystemStatus(enabled: boolean) {
  const { data, isLoading } = useWorkerHealth(enabled);
  if (isLoading) return { icon: 'refresh', color: 'secondary' as const, text: 'Kijken of alles werkt' };
  if (!data) return { icon: 'exclamation-triangle', color: 'warning' as const, text: 'Niet te zien of alles werkt' };
  const broken = data.workers.filter(falters).length;
  if (broken === 0) return { icon: 'check-mark-circle', color: 'success' as const, text: 'Alles werkt' };
  return {
    icon: 'exclamation-triangle',
    color: data.workers.some((w) => w.health === 'down') ? ('critical' as const) : ('warning' as const),
    text: broken === 1 ? '1 onderdeel hapert' : `${broken} onderdelen haperen`,
  };
}

function lastBackup(at: string | null | undefined): string {
  if (!at) return 'Nog niet eerder gemaakt';
  const moment = new Date(at).toLocaleString('nl-NL', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Amsterdam',
  });
  return `Laatst gemaakt op ${moment}`;
}

function BackupRow() {
  const { info, make } = useBackup();
  const text = info.isLoading ? 'Kijken wanneer de laatste was' : info.data ? lastBackup(info.data.last_export_at) : 'Niet te zien wanneer de laatste was';
  return (
    <nldd-list-item>
      <nldd-icon-cell icon="database" size="20" color="accent" />
      <nldd-spacer-cell size="12" />
      <nldd-text-cell min-width="80px" text="Back-up" supporting-text={text} />
      <nldd-spacer-cell size="8" />
      <nldd-cell width="fit-content">
        <NlddButton text="Maak back-up" variant="secondary" size="sm" loading={make.isPending} onClick={() => make.mutate()} />
      </nldd-cell>
    </nldd-list-item>
  );
}

/**
 * What an administrator wants to know first: does everything work, and is
 * there a backup. On top of Systeem, and with `link` on the first screen of
 * Beheer, where the row leads to Systeem.
 */
export function SystemSummary({ link = false }: { link?: boolean }) {
  const { hasSystemPermission } = usePermissions();
  const seesStatus = hasSystemPermission('config:manage');
  const { icon, color, text } = useSystemStatus(seesStatus);
  const status = (
    <>
      <nldd-icon-cell icon={icon} size="20" color={color} />
      <nldd-spacer-cell size="12" />
      <nldd-text-cell text={text} />
    </>
  );
  return (
    <nldd-list appearance="box-base" accessible-label="Stand van het systeem">
      {seesStatus &&
        (link ? (
          <NlddListItemLink to="/admin?tab=system">
            {status}
            <nldd-spacer-cell size="8" />
            <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
          </NlddListItemLink>
        ) : (
          <nldd-list-item>{status}</nldd-list-item>
        ))}
      {hasSystemPermission('database:backup') && <BackupRow />}
    </nldd-list>
  );
}
