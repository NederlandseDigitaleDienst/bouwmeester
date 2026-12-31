import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  getSyncStatus,
  getSyncLog,
  triggerSync,
  triggerAllSyncs,
  SYNC_LABELS,
  type SyncEndpoint,
} from '@/api/syncStatus';
import { LoadError } from '@/components/common/LoadError';
import { Card } from '@/components/common/Card';
import { Modal } from '@/components/common/Modal';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { NlddButton } from '@/components/nldd/NlddButton';

const ENDPOINTS: SyncEndpoint[] = [
  'tooi',
  'ministeries-csv',
  'rio',
  'organogram',
  'tk-personen',
  'kabinet',
  'abd',
  'historische-kabinetten',
  'onderwijsinstellingen',
  'wikidata-qid',
];

// Mapping van sync-endpoint naar bron-key in tooi_sync_log
const ENDPOINT_NAAR_BRON: Record<SyncEndpoint, string> = {
  'tooi': 'tooi',
  'ministeries-csv': 'ministeries_csv',
  'rio': 'rio',
  'organogram': 'organogram',
  'tk-personen': 'tk_odata',
  'kabinet': 'kabinet',
  'abd': 'abd_scrape',
  'historische-kabinetten': 'kabinet',
  'onderwijsinstellingen': 'onderwijs',
  'wikidata-qid': 'wikidata',
};

const LOG_ACTION_COLOR: Record<string, 'success' | 'warning' | 'critical' | 'neutral'> = {
  add: 'success',
  soft_delete: 'warning',
  conflict: 'critical',
};

function relatieveTijd(iso: string): string {
  const dt = new Date(iso);
  const ms = Date.now() - dt.getTime();
  const min = Math.floor(ms / 60000);
  if (min < 1) return 'zojuist';
  if (min < 60) return `${min} min geleden`;
  const u = Math.floor(min / 60);
  if (u < 24) return `${u} uur geleden`;
  const d = Math.floor(u / 24);
  return `${d} dagen geleden`;
}

export function SyncStatusManager() {
  const queryClient = useQueryClient();
  const [busyEndpoint, setBusyEndpoint] = useState<SyncEndpoint | 'all' | null>(
    null,
  );
  const [opened, setOpened] = useState<SyncEndpoint | null>(null);
  const openedBron = opened ? ENDPOINT_NAAR_BRON[opened] : null;

  const { data: logEntries = [] } = useQuery({
    queryKey: ['sync-log', openedBron],
    queryFn: () => getSyncLog(openedBron ?? undefined, 30),
    enabled: openedBron !== null,
  });

  const { data, isLoading, isLoadingError, refetch } = useQuery({
    queryKey: ['sync-status'],
    queryFn: getSyncStatus,
    refetchInterval: 30_000,
  });

  const runMutation = useMutation({
    mutationFn: async (endpoint: SyncEndpoint) => {
      setBusyEndpoint(endpoint);
      try {
        return await triggerSync(endpoint);
      } finally {
        setBusyEndpoint(null);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sync-status'] });
    },
  });

  const runAllMutation = useMutation({
    mutationFn: async () => {
      setBusyEndpoint('all');
      try {
        return await triggerAllSyncs();
      } finally {
        setBusyEndpoint(null);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sync-status'] });
    },
  });

  if (isLoading) return <LoadingSpinner />;
  if (isLoadingError) return <LoadError what="De sync-status" singular onRetry={refetch} />;

  return (
    <nldd-container gap="16">
      <nldd-container layout="wrap" gap="16" vertical-alignment="top">
        <nldd-container grow width="240px" gap="4">
          <nldd-title size="display-5"><h2>Overheidsorganisaties</h2></nldd-title>
          <nldd-text size="sm" color="secondary">
            <p>
              De worker haalt de Tweede Kamer, het kabinet en de ABD elke dag op. TOOI, RIO, CSV en
              organogram volgen wekelijks.
            </p>
          </nldd-text>
        </nldd-container>
        <NlddButton
          variant="primary"
          text="Alles syncen"
          startIcon="refresh"
          loading={busyEndpoint === 'all'}
          onClick={() => runAllMutation.mutate()}
          disabled={busyEndpoint !== null}
        />
      </nldd-container>

      {data && (
        <nldd-container layout="grid" column-count={4} sm-column-count={2} gap="12">
          {Object.entries(data.actief_per_bron).map(([bron, count]) => (
            <Card key={bron}>
              <nldd-container gap="0">
                <nldd-text size="xs" color="secondary"><p>Actief, {bron}</p></nldd-text>
                <nldd-text size="lg" weight="bold"><p>{count}</p></nldd-text>
              </nldd-container>
            </Card>
          ))}
          <Card>
            <nldd-container gap="0">
              <nldd-text size="xs" color="secondary"><p>Open conflicten</p></nldd-text>
              <nldd-text size="lg" weight="bold"><p>{data.open_reconciliations}</p></nldd-text>
            </nldd-container>
          </Card>
        </nldd-container>
      )}

      <nldd-list appearance="box-base" accessible-label="Sync-status per bron">
        {ENDPOINTS.map((ep) => {
          const laatste = data?.laatste_run_per_bron[ENDPOINT_NAAR_BRON[ep]];
          return (
            <NlddListItemButton key={ep} onClick={() => setOpened(ep)}>
              <nldd-text-cell
                text={SYNC_LABELS[ep]}
                supporting-text={laatste ? `Laatste run ${relatieveTijd(laatste)}` : 'Nog niet uitgevoerd'}
              />
              {(busyEndpoint === ep || busyEndpoint === 'all') && (
                <nldd-cell width="fit-content"><nldd-activity-indicator size="20" text="Bezig" /></nldd-cell>
              )}
              <nldd-spacer-cell size="8" />
              <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
            </NlddListItemButton>
          );
        })}
      </nldd-list>

      <Modal
        open={!!opened}
        onClose={() => setOpened(null)}
        title={opened ? SYNC_LABELS[opened] : 'Bron'}
        placement="right"
        size="md"
        footer={
          <NlddButton
            text="Nu uitvoeren"
            startIcon="media-play"
            loading={!!opened && busyEndpoint === opened}
            disabled={busyEndpoint !== null}
            onClick={() => {
              if (opened) runMutation.mutate(opened);
            }}
          />
        }
      >
        <nldd-container gap="16">
          <nldd-text size="sm" color="secondary">
            <p>
              {openedBron && data?.laatste_run_per_bron[openedBron]
                ? `Laatste run: ${new Date(data.laatste_run_per_bron[openedBron]).toLocaleString('nl-NL')}`
                : 'Deze bron is nog niet uitgevoerd.'}
            </p>
          </nldd-text>
          <nldd-title size="display-6"><h3>Laatste 30 wijzigingen</h3></nldd-title>
          <nldd-list accessible-label="Laatste wijzigingen">
            {logEntries.map((entry) => (
              <nldd-list-item key={entry.id}>
                <nldd-text-cell
                  text={
                    entry.note ||
                    (entry.after && typeof entry.after.naam === 'string'
                      ? entry.after.naam
                      : entry.tooi_uri || 'Zonder omschrijving')
                  }
                  supporting-text={new Date(entry.created_at).toLocaleString('nl-NL')}
                />
                <nldd-cell width="fit-content">
                  <nldd-tag
                    text={entry.action}
                    color={LOG_ACTION_COLOR[entry.action] ?? 'neutral'}
                    size="sm"
                  />
                </nldd-cell>
              </nldd-list-item>
            ))}
            <nldd-inline-dialog slot="empty" text="Nog geen wijzigingen" />
          </nldd-list>
        </nldd-container>
      </Modal>
    </nldd-container>
  );
}
