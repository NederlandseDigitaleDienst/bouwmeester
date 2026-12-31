import { useState } from 'react';
import { LoadError } from '@/components/common/LoadError';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useMyApiKeys, useRevokeMyApiKey } from '@/hooks/useApiKeys';
import { ApiKeyList } from './ApiKeyList';
import { ApiKeyModal } from './ApiKeyModal';

export function ApiKeySettings() {
  const { data: keys, isLoading, isLoadingError, refetch } = useMyApiKeys();
  const revoke = useRevokeMyApiKey();
  const [adding, setAdding] = useState(false);

  return (
    <nldd-card>
      <nldd-container padding="24" sm-padding="16" gap="16">
        <nldd-container gap="2">
          <nldd-title size="display-5"><h2>API-sleutels</h2></nldd-title>
          <nldd-text size="sm" color="secondary">
            <p>
              Laat een eigen programma meelezen met wat jij in Bouwmeester ziet. Het kan niets wijzigen. Een sleutel werkt
              90 dagen, zolang je zelf minstens elke 30 dagen inlogt.
            </p>
          </nldd-text>
        </nldd-container>
        {isLoading ? (
          <nldd-activity-indicator size="20" show-text text="Laden..." />
        ) : isLoadingError ? (
          <LoadError what="Je API-sleutels" onRetry={refetch} />
        ) : (
          <nldd-container gap="12">
            {!!keys?.length && (
              <ApiKeyList
                keys={keys}
                title={(key) => key.naam}
                onRevoke={revoke.mutateAsync}
                revoking={revoke.isPending}
              />
            )}
            <NlddButton
              variant="secondary"
              text="API-sleutel toevoegen"
              startIcon="plus"
              onClick={() => setAdding(true)}
            />
          </nldd-container>
        )}
      </nldd-container>
      {adding && <ApiKeyModal onClose={() => setAdding(false)} />}
    </nldd-card>
  );
}
