import { errorDetail } from '@/api/client';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useSyncPersoon } from '@/hooks/useSmoelenboek';

/**
 * Puts a person in the Mattermost teams and channels of their units and
 * samenwerkingsverbanden. Never removes anyone.
 */
export function MattermostSyncButton({ personId }: { personId: string }) {
  const sync = useSyncPersoon();
  const r = sync.data;
  return (
    <nldd-container gap="8">
      <nldd-container layout="row">
        <NlddButton
          text="Mattermost bijwerken"
          startIcon="refresh"
          variant="secondary"
          size="sm"
          loading={sync.isPending}
          disabled={sync.isPending}
          onClick={() => sync.mutate(personId)}
        />
      </nldd-container>
      {sync.isError && <nldd-text size="xs" color="critical"><p>{errorDetail(sync.error) || 'Bijwerken is niet gelukt.'}</p></nldd-text>}
      {r && (
        <nldd-text size="xs" color="secondary">
          <p>{r.reden
            ? r.reden
            : r.toegevoegd.length
              ? `Toegevoegd aan ${r.toegevoegd.join(', ')}.`
              : 'Alles was al goed.'}
          {r.mislukt.length > 0 && ` Niet gelukt: ${r.mislukt.join(', ')}.`}</p>
        </nldd-text>
      )}
    </nldd-container>
  );
}
