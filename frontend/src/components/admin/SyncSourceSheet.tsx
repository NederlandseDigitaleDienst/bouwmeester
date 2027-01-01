import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSyncChanges, getSyncRuns, type SyncRun, type SyncSource } from '@/api/syncStatus';
import { AfterPaint } from '@/components/common/AfterPaint';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DetailMetadataGrid } from '@/components/common/DetailMetadataGrid';
import { DetailSection } from '@/components/common/DetailSection';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { formatDateTimeShort } from '@/utils/dates';
import { changeSubject, changeText, inUseText, isBusy, rhythmText, runResult, STATE_TAG } from './syncText';

function Problem({ source, run }: { source: SyncSource; run: SyncRun }) {
  const kept = 'De gegevens van de vorige keer zijn blijven staan.';
  if (source.state === 'held') {
    return (
      <nldd-banner
        variant="warning"
        text="Dit resultaat is niet verwerkt"
        supporting-text={`${run.message ?? ''} ${kept} Klopt het toch, kies dan "Toch verwerken".`}
      />
    );
  }
  if (source.state === 'failed') {
    return (
      <nldd-banner
        variant="critical"
        text="Ophalen is niet gelukt"
        supporting-text={[run.message, kept, source.next_run_at && 'Het wordt vanzelf opnieuw geprobeerd.'].filter(Boolean).join(' ')}
      />
    );
  }
  if (source.state === 'overdue') {
    return (
      <nldd-banner
        variant="warning"
        text="Te lang niet opgehaald"
        supporting-text="Kijk in Beheer bij Systeem of het achtergrondproces draait."
      />
    );
  }
  return null;
}

/** What a run that went through had to say. */
function Remarks({ run }: { run: SyncRun }) {
  const remarks = [...run.warnings, ...run.notes];
  if (remarks.length === 0) return null;
  return (
    <DetailSection title="Opmerkingen">
      <nldd-list accessible-label="Opmerkingen">
        {remarks.map((remark) => (
          <nldd-list-item key={remark} size="sm">
            <nldd-text-cell text={remark} />
          </nldd-list-item>
        ))}
      </nldd-list>
    </DetailSection>
  );
}

function Changes({ source }: { source: SyncSource }) {
  const { data = [], isLoading, isLoadingError, refetch } = useQuery({
    // A new run brings new changes.
    queryKey: ['sync-status', source.bron, 'changes', source.last_run?.id],
    queryFn: () => getSyncChanges(source.bron),
  });
  if (isLoading) return <LoadingSpinner />;
  if (isLoadingError) return <LoadError what="De wijzigingen" onRetry={refetch} />;
  return (
    <DetailSection title="Laatste wijzigingen">
      <nldd-list accessible-label="Laatste wijzigingen">
        {data.map((change) => (
          <nldd-list-item key={change.id}>
            <nldd-text-cell text={changeSubject(change)} supporting-text={changeText(change)} />
          </nldd-list-item>
        ))}
        <nldd-inline-dialog slot="empty" text="Nog geen wijzigingen" />
      </nldd-list>
    </DetailSection>
  );
}

function Runs({ source }: { source: SyncSource }) {
  const { data = [] } = useQuery({
    queryKey: ['sync-status', source.bron, 'runs', source.last_run?.id, source.state],
    queryFn: () => getSyncRuns(source.bron),
  });
  const finished = data.filter((run) => run.finished_at);
  if (finished.length === 0) return null;
  return (
    <DetailSection title="Vorige keren">
      <nldd-list accessible-label="Vorige keren">
        {finished.map((run) => (
          <nldd-list-item key={run.id} size="sm">
            <nldd-text-cell
              text={formatDateTimeShort(run.finished_at!)}
              supporting-text={run.message && run.status !== 'ok' ? `${runResult(run)}: ${run.message}` : runResult(run)}
            />
          </nldd-list-item>
        ))}
      </nldd-list>
    </DetailSection>
  );
}

interface SyncSourceSheetProps {
  source: SyncSource | undefined;
  onClose: () => void;
  onRequest: (bron: string, forced: boolean) => void;
  requesting: boolean;
}

/** One source: whether it works, what it brought and what it changed. */
export function SyncSourceSheet({ source, onClose, onRequest, requesting }: SyncSourceSheetProps) {
  const [confirming, setConfirming] = useState(false);
  const tag = source && STATE_TAG[source.state];
  const busy = !!source && (requesting || isBusy(source));
  const run = source?.last_run;

  return (
    <>
      <Modal
        open={!!source}
        onClose={onClose}
        title={source?.naam ?? 'Bron'}
        placement="right"
        largeTitle
        size="md"
        titleTags={tag && <nldd-tag text={tag.text} color={tag.color} />}
        footer={
          source && (
            <nldd-button-group>
              {source.state === 'held' && (
                <NlddButton text="Toch verwerken" variant="secondary" disabled={busy} onClick={() => setConfirming(true)} />
              )}
              <NlddButton
                text="Haal nu op"
                startIcon="refresh"
                loading={busy}
                onClick={() => onRequest(source.bron, false)}
              />
            </nldd-button-group>
          )
        }
      >
        {source && (
          <nldd-container gap="24">
            <nldd-text size="sm"><p>{source.gebruik}</p></nldd-text>
            {run && <Problem source={source} run={run} />}
            <DetailMetadataGrid
              items={[
                { label: 'In gebruik', value: inUseText(source) },
                { label: 'Ritme', value: rhythmText(source.every_hours) },
                { label: 'Laatst opgehaald', value: source.last_good_at && formatDateTimeShort(source.last_good_at) },
                { label: 'Resultaat', value: run?.status === 'ok' ? runResult(run) : null },
                { label: 'Laatste wijziging', value: source.last_change_at && formatDateTimeShort(source.last_change_at) },
                { label: 'Volgende keer', value: !isBusy(source) && source.next_run_at && formatDateTimeShort(source.next_run_at) || null },
              ]}
            />
            {run?.status === 'ok' && <Remarks run={run} />}
            <AfterPaint>
              <Changes source={source} />
              <Runs source={source} />
            </AfterPaint>
          </nldd-container>
        )}
      </Modal>
      <ConfirmDialog
        open={confirming && source?.state === 'held'}
        onClose={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          if (source) onRequest(source.bron, true);
        }}
        title="Toch verwerken?"
        cancelLabel="Laat staan"
        confirmLabel="Verwerk toch"
      >
        {`${run?.message ?? ''} De bron wordt opnieuw opgehaald en zonder deze controle verwerkt. Wat je zelf hebt ingevoerd blijft staan.`}
      </ConfirmDialog>
    </>
  );
}
