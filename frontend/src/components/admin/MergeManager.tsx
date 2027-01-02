import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getOrganisatieFlatMetHistorisch } from '@/api/organisatie';
import { listReconciliations, manualMerge, scanOrphanHandmatig } from '@/api/reconciliation';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { InDelen } from '@/components/common/InDelen';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useToast } from '@/contexts/ToastContext';
import { useFormCheck } from '@/hooks/useFormCheck';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { formatOrganisatieType } from '@/types';
import { formatDateShort } from '@/utils/dates';

const CHANGED = [['reconciliation'], ['organisatie']];

const isManual = (bron?: string | null) => !bron || bron === 'handmatig';

/** Two eenheden into one, for what the scan does not find. */
function MergeForm() {
  const { showSuccess } = useToast();
  // Ended ones too: a double can have been ended already.
  const { data: eenheden = [] } = useQuery({
    queryKey: ['organisatie', 'flat', 'historisch'],
    queryFn: getOrganisatieFlatMetHistorisch,
  });
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [confirming, setConfirming] = useState(false);

  const source = eenheden.find((e) => e.id === sourceId);
  const target = eenheden.find((e) => e.id === targetId);
  const options = useMemo(
    () =>
      eenheden
        .map((e) => ({
          value: e.id,
          label: e.naam,
          aliases: e.afkorting,
          description: [
            formatOrganisatieType(e.type),
            e.afkorting,
            isManual(e.bron) ? null : 'uit een bron',
            e.geldig_tot ? 'beëindigd' : null,
          ]
            .filter(Boolean)
            .join(' · '),
        }))
        .sort((a, b) => a.label.localeCompare(b.label, 'nl')),
    [eenheden],
  );

  const { errors, check } = useFormCheck({
    source: !sourceId && 'Er moet een eenheid gekozen zijn.',
    target:
      (!targetId && 'Er moet een eenheid gekozen zijn.') ||
      (sourceId === targetId && 'Er moet een andere eenheid gekozen zijn dan die verdwijnt.') ||
      // A group such as "Marktpartijen en overige" only holds others together.
      (target?.bron === 'synthetisch' && 'Dit is een verzamelgroep. Er moet een echte eenheid gekozen zijn.'),
  });

  const merge = useMutationWithError({
    mutationFn: () => manualMerge(sourceId, targetId),
    errorMessage: 'Samenvoegen is niet gelukt',
    invalidateKeys: CHANGED,
    onSuccess: () => {
      showSuccess('De eenheden zijn samengevoegd.');
      setSourceId('');
      setTargetId('');
    },
  });
  const swap = () => {
    setSourceId(targetId);
    setTargetId(sourceId);
  };

  return (
    <nldd-container gap="16">
      <nldd-container gap="4">
        <nldd-title size="display-6"><h3>Twee eenheden samenvoegen</h3></nldd-title>
        <nldd-text size="sm" color="secondary">
          <p>
            Mensen, leads, opdrachten en onderliggende eenheden verhuizen naar de eenheid die blijft. Komt een van de
            twee uit een bron, laat die dan staan.
          </p>
        </nldd-text>
      </nldd-container>
      <nldd-container layout="wrap" gap="12" vertical-alignment="bottom">
        <nldd-container grow width="240px">
          <CreatableSelect
            label="Deze verdwijnt"
            value={sourceId}
            onChange={setSourceId}
            options={options}
            placeholder="Zoek een eenheid"
            emptyMessage="Geen eenheid gevonden"
            error={errors.source}
            required
          />
        </nldd-container>
        <NlddIconButton
          icon="arrow-left-right"
          accessibleLabel="Omwisselen"
          variant="neutral-transparent"
          disabled={!sourceId && !targetId}
          onClick={swap}
        />
        <nldd-container grow width="240px">
          <CreatableSelect
            label="Deze blijft"
            value={targetId}
            onChange={setTargetId}
            options={options}
            placeholder="Zoek een eenheid"
            emptyMessage="Geen eenheid gevonden"
            error={errors.target}
            required
          />
        </nldd-container>
      </nldd-container>
      {source && target && !isManual(source.bron) && isManual(target.bron) && (
        <nldd-banner
          variant="warning"
          size="sm"
          text={`${source.naam} komt uit een bron en zou verdwijnen`}
          supporting-text="Meestal wil je het andersom."
        >
          <div slot="actions">
            <NlddButton variant="neutral-tinted" size="sm" text="Wissel om" onClick={swap} />
          </div>
        </nldd-banner>
      )}
      <nldd-container layout="row">
        <NlddButton text="Samenvoegen" variant="secondary" onClick={() => check() && setConfirming(true)} />
      </nldd-container>
      <ConfirmDialog
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={() => merge.mutate(undefined, { onSettled: () => setConfirming(false) })}
        title="Eenheden samenvoegen?"
        confirmLabel="Voeg samen"
        cancelLabel="Houd apart"
        variant="danger"
        loading={merge.isPending}
      >
        {`${source?.naam ?? ''} verdwijnt. Alles wat eraan hangt gaat naar ${target?.naam ?? ''}. Dit kan niet terug.`}
      </ConfirmDialog>
    </nldd-container>
  );
}

function Scan() {
  const scan = useMutationWithError({
    mutationFn: scanOrphanHandmatig,
    errorMessage: 'Zoeken is niet gelukt',
    invalidateKeys: [['reconciliation']],
  });
  const found = scan.data?.new_reconciliations;
  return (
    <nldd-container gap="12">
      <nldd-container gap="4">
        <nldd-title size="display-6"><h3>Dubbele eenheden zoeken</h3></nldd-title>
        <nldd-text size="sm" color="secondary">
          <p>
            Vergelijkt wat zelf is ingevoerd met de openbare bronnen, op naam en afkorting. Wat dubbel lijkt, komt bij Te
            beoordelen te staan.
          </p>
        </nldd-text>
      </nldd-container>
      <nldd-container layout="wrap" gap="12" vertical-alignment="center">
        <NlddButton text="Zoek dubbele" variant="secondary" loading={scan.isPending} onClick={() => scan.mutate(undefined)} />
        {found !== undefined && (
          <nldd-text size="sm" role="status">
            <p>{found === 0 ? 'Niets nieuws gevonden.' : `${found} gevonden, zie Te beoordelen.`}</p>
          </nldd-text>
        )}
      </nldd-container>
    </nldd-container>
  );
}

/** What was decided before about doubles. */
function Decided() {
  const { data, isLoading, isLoadingError, refetch } = useQuery({
    queryKey: ['reconciliation', 'decided'],
    queryFn: async () => (await Promise.all([listReconciliations('merged'), listReconciliations('ignored')])).flat(),
  });
  if (isLoading) return <LoadingSpinner />;
  if (isLoadingError || !data) return <LoadError what="De eerdere besluiten" onRetry={refetch} />;
  if (data.length === 0) return null;
  const rows = [...data].sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <nldd-container gap="12">
      <nldd-title size="display-6"><h3>Eerder besloten</h3></nldd-title>
      <InDelen rows={rows} wat="besluiten">
        {(shown) => (
          <nldd-list appearance="box-base" accessible-label="Eerder besloten">
            {shown.map((item) => (
              <nldd-list-item key={item.id}>
                {/* After a merge only the name of the one that stayed is left. */}
                <nldd-text-cell
                  text={item.handmatige_naam ?? item.kandidaat_naam ?? 'Eenheid die niet meer bestaat'}
                  supporting-text={[
                    item.handmatige_naam && item.kandidaat_naam && `Leek op ${item.kandidaat_naam}`,
                    `Gevonden op ${formatDateShort(item.created_at)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
                <nldd-cell width="fit-content">
                  <nldd-text size="sm" color="secondary">
                    <p>{item.status === 'merged' ? 'Samengevoegd' : 'Niet dubbel'}</p>
                  </nldd-text>
                </nldd-cell>
              </nldd-list-item>
            ))}
          </nldd-list>
        )}
      </InDelen>
    </nldd-container>
  );
}

/** Joining eenheden: find doubles, join two by hand, and what was decided before. */
export function MergeManager() {
  return (
    <nldd-container gap="32">
      <MergeForm />
      <Scan />
      <Decided />
    </nldd-container>
  );
}
