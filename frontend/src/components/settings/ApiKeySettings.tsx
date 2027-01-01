import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { InstellingenBlok } from '@/components/common/InstellingenBlok';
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
    <InstellingenBlok icon="terminal" titel="API-sleutels" samenvatting={keys ? (keys.length ? `${keys.length} in gebruik` : 'geen') : undefined} uitleg="Laat een eigen programma meelezen met wat jij in Bouwmeester ziet. Het kan niets wijzigen. Een sleutel werkt 90 dagen, zolang je zelf minstens elke 30 dagen inlogt.">
        {isLoading ? (
          <LoadingSpinner padding="16" />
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
      {adding && <ApiKeyModal onClose={() => setAdding(false)} />}
    </InstellingenBlok>
  );
}
