import { EmptyState } from '@/components/common/EmptyState';
import { LoadError } from '@/components/common/LoadError';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { ApiKeyList } from '@/components/settings/ApiKeyList';
import { useAllApiKeys, useRevokeAnyApiKey } from '@/hooks/useApiKeys';

/** The personal keys of everyone: who has one, whether it is used, and a way to stop it. */
export function ApiKeyManager() {
  const { data: keys, isLoading, isLoadingError, refetch } = useAllApiKeys();
  const revoke = useRevokeAnyApiKey();

  if (isLoading) return <LoadingSpinner padding="32" />;
  if (isLoadingError) return <LoadError what="De API-sleutels" onRetry={refetch} />;
  if (!keys?.length) return <EmptyState icon="key" title="Niemand heeft een persoonlijke API-sleutel" />;

  return (
    <nldd-container gap="16">
      <ApiKeyList
        keys={keys}
        title={(key) => `${key.person_naam}: ${key.naam}`}
        onRevoke={revoke.mutateAsync}
        revoking={revoke.isPending}
      />
      <nldd-text size="xs" color="secondary">
        <p>
          Met zo'n sleutel leest een eigen programma wat die persoon zelf ziet. Wijzigen kan er niet mee. Sleutels van
          agents staan hier niet bij; die vernieuw je bij Organisatie &rsaquo; Mensen.
        </p>
      </nldd-text>
    </nldd-container>
  );
}
