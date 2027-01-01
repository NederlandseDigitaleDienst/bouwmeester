import { useQuery } from '@tanstack/react-query';
import { getSyncStatus, requestAllSyncs, requestSync, type SyncSource } from '@/api/syncStatus';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddListItemButton, NlddListItemLink } from '@/components/nldd/NlddLink';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { useUrlSheet } from '@/hooks/useUrlSheet';
import { SyncSourceSheet } from './SyncSourceSheet';
import { inUseText, isBusy, lastRunText, needsAttention, STATE_TAG } from './syncText';

const KEY = ['sync-status'];

function SourceRow({ source, onOpen }: { source: SyncSource; onOpen: () => void }) {
  const tag = STATE_TAG[source.state];
  return (
    <NlddListItemButton onClick={onOpen}>
      <nldd-text-cell
        text={source.naam}
        supporting-text={`${inUseText(source)} · ${lastRunText(source)}`}
      />
      {tag && (
        <nldd-cell width="fit-content"><nldd-tag text={tag.text} color={tag.color} size="sm" /></nldd-cell>
      )}
      {source.state === 'running' && (
        <nldd-cell width="fit-content"><nldd-activity-indicator size="20" text="Wordt opgehaald" /></nldd-cell>
      )}
      <nldd-spacer-cell size="8" />
      <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
    </NlddListItemButton>
  );
}

export function SyncStatusManager() {
  const sheet = useUrlSheet();
  const { data, isLoading, isLoadingError, refetch } = useQuery({
    queryKey: KEY,
    queryFn: getSyncStatus,
    // The worker looks every few seconds, so follow it closely while it works.
    refetchInterval: (query) => (query.state.data?.sources.some(isBusy) ? 3_000 : 30_000),
  });

  const requestOne = useMutationWithError({
    mutationFn: ({ bron, forced }: { bron: string; forced: boolean }) => requestSync(bron, forced),
    errorMessage: 'Ophalen starten is niet gelukt',
    invalidateKeys: [KEY],
  });
  const requestAll = useMutationWithError({
    mutationFn: requestAllSyncs,
    errorMessage: 'Ophalen starten is niet gelukt',
    invalidateKeys: [KEY],
  });

  if (isLoading) return <LoadingSpinner />;
  if (isLoadingError || !data) return <LoadError what="De sync-status" singular onRetry={refetch} />;

  const { sources, open_reconciliations: open, open_vertrek: vertrokken } = data;
  const troubled = sources.filter(needsAttention);
  // The server gives the order in which they run; what needs someone comes first.
  const ordered = [...troubled, ...sources.filter((source) => !needsAttention(source))];

  return (
    <nldd-container gap="16">
      <nldd-container layout="wrap" gap="16" vertical-alignment="top">
        <nldd-container grow width="240px" gap="4">
          <nldd-title size="display-5"><h2>Gegevens van buiten</h2></nldd-title>
          <nldd-text size="sm" color="secondary">
            <p>
              Organisaties en mensen die Bouwmeester uit openbare bronnen haalt. Wat je zelf invoert, blijft altijd staan.
            </p>
          </nldd-text>
        </nldd-container>
        <NlddButton
          text="Haal alles op"
          startIcon="refresh"
          loading={requestAll.isPending || sources.every((source) => source.every_hours === null || isBusy(source))}
          onClick={() => requestAll.mutate(undefined)}
        />
      </nldd-container>

      {troubled.length > 0 && (
        <nldd-banner
          variant="warning"
          size="sm"
          text={troubled.length === 1 ? '1 bron vraagt aandacht' : `${troubled.length} bronnen vragen aandacht`}
          supporting-text="De gegevens van de vorige keer zijn blijven staan."
        />
      )}

      {open + vertrokken > 0 && (
        <nldd-list appearance="box-base" accessible-label="Te beoordelen">
          {vertrokken > 0 && (
            <NlddListItemLink to="/admin?tab=vertrokken">
              <nldd-text-cell
                text={vertrokken === 1 ? '1 persoon is waarschijnlijk vertrokken' : `${vertrokken} mensen zijn waarschijnlijk vertrokken`}
                supporting-text="Ze staan nog in hun functie. Bevestig het of wijs het af."
              />
              <nldd-spacer-cell size="8" />
              <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
            </NlddListItemLink>
          )}
          {open > 0 && (<NlddListItemLink to="/admin?tab=reconciliation">
            <nldd-text-cell
              text={open === 1 ? '1 organisatie staat er mogelijk dubbel in' : `${open} organisaties staan er mogelijk dubbel in`}
              supporting-text="Kies bij Reconciliatie of ze samen moeten."
            />
            <nldd-spacer-cell size="8" />
            <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
          </NlddListItemLink>)}
        </nldd-list>
      )}

      <nldd-list appearance="box-base" accessible-label="Bronnen">
        {ordered.map((source) => (
          <SourceRow key={source.bron} source={source} onOpen={() => sheet.push('bron', source.bron)} />
        ))}
      </nldd-list>

      <SyncSourceSheet
        source={sources.find((source) => source.bron === sheet.params.get('bron'))}
        onClose={() => sheet.close('bron')}
        onRequest={(bron, forced) => requestOne.mutate({ bron, forced })}
        requesting={requestOne.isPending}
      />
    </nldd-container>
  );
}
