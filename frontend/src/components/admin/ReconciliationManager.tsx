import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  ignoreReconciliation,
  listReconciliations,
  mergeReconciliation,
  type ReconciliationItem,
} from '@/api/reconciliation';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { InDelen } from '@/components/common/InDelen';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useMutationWithError } from '@/hooks/useMutationWithError';
import { DoubleCard } from './DoubleCard';

/** Eenheden that were typed in and came from a source as well. Nothing changes until someone says so here. */
export function ReconciliationManager() {
  const { data, isLoading, isLoadingError, refetch } = useQuery({
    queryKey: ['reconciliation', 'open'],
    queryFn: () => listReconciliations('open'),
  });
  const [merging, setMerging] = useState<ReconciliationItem | null>(null);
  const merge = useMutationWithError({
    mutationFn: mergeReconciliation,
    errorMessage: 'Samenvoegen is niet gelukt',
    invalidateKeys: [['reconciliation'], ['organisatie']],
  });
  const ignore = useMutationWithError({
    mutationFn: ignoreReconciliation,
    errorMessage: 'Bewaren is niet gelukt',
    invalidateKeys: [['reconciliation']],
  });

  if (isLoading) return <LoadingSpinner />;
  if (isLoadingError || !data) return <LoadError what="De dubbele eenheden" onRetry={refetch} />;

  return (
    <nldd-container gap="16">
      <nldd-container gap="4">
        <nldd-title size="display-5"><h2>Mogelijk dubbele eenheden</h2></nldd-title>
        <nldd-text size="sm" color="secondary">
          <p>
            Deze eenheden zijn zelf ingevoerd en kwamen ook uit een openbare bron. Bij samenvoegen gaan mensen, leads en
            opdrachten naar de eenheid uit de bron.
          </p>
        </nldd-text>
      </nldd-container>
      {data.length === 0 && <EmptyState icon="inbox" title="Geen dubbele eenheden" />}
      <InDelen rows={data} wat="dubbele eenheden">
        {(shown) =>
          shown.map((item) => (
            <DoubleCard key={item.id} item={item}>
              <nldd-container layout="wrap" gap="12">
                {item.kandidaat_id && (
                  <NlddButton
                    variant="secondary"
                    text="Samenvoegen"
                    accessibleLabel={`${item.handmatige_naam} samenvoegen`}
                    disabled={merge.isPending}
                    onClick={() => setMerging(item)}
                  />
                )}
                <NlddButton
                  variant="neutral-transparent"
                  text="Niet dubbel"
                  accessibleLabel={`${item.handmatige_naam} is niet dubbel`}
                  disabled={ignore.isPending && ignore.variables === item.id}
                  onClick={() => ignore.mutate(item.id)}
                />
              </nldd-container>
            </DoubleCard>
          ))
        }
      </InDelen>
      <ConfirmDialog
        open={!!merging}
        onClose={() => setMerging(null)}
        onConfirm={() => {
          if (merging) merge.mutate(merging.id, { onSettled: () => setMerging(null) });
        }}
        title="Eenheden samenvoegen?"
        confirmLabel="Voeg samen"
        cancelLabel="Houd apart"
        variant="danger"
        loading={merge.isPending}
      >
        {`De zelf ingevoerde eenheid ${merging?.handmatige_naam ?? ''} verdwijnt. Alles wat eraan hangt gaat naar ${merging?.kandidaat_naam ?? 'de eenheid uit de bron'}. Dit kan niet terug.`}
      </ConfirmDialog>
    </nldd-container>
  );
}
