import { useState } from 'react';
import { PersonList } from '@/components/people/PersonList';
import { PersonEditForm } from '@/components/people/PersonEditForm';
import { LoadError } from '@/components/common/LoadError';
import { usePermissions } from '@/hooks/usePermissions';
import { usePeople } from '@/hooks/usePeople';
import { usePersonFormSubmit } from '@/hooks/usePersonFormSubmit';
import type { Person } from '@/types';

/** Everyone, as a view of Organisatie. */
export function PeoplePage() {
  const mayAdd = usePermissions().hasPermission('people:create');
  const [showForm, setShowForm] = useState(false);
  // Only an agent that was just made: its key is shown once, in the form.
  const [createdAgent, setCreatedAgent] = useState<(Person & { api_key?: string | null }) | null>(null);

  const { data: people = [], isLoading, isLoadingError, refetch } = usePeople({ refetchInterval: 60_000 });

  const closeForm = () => {
    setShowForm(false);
    setCreatedAgent(null);
  };
  const { handleSubmit, isPending } = usePersonFormSubmit(closeForm, (person) => {
    if (person.api_key && person.is_agent) setCreatedAgent(person);
  });

  return (
    <nldd-container gap="24">
      {isLoadingError ? (
        <LoadError what="De personen" onRetry={refetch} />
      ) : (
        <PersonList
          people={people}
          isLoading={isLoading}
          onAdd={
            mayAdd
              ? () => {
                  setCreatedAgent(null);
                  setShowForm(true);
                }
              : undefined
          }
        />
      )}

      <PersonEditForm
        open={showForm}
        onClose={closeForm}
        onSubmit={handleSubmit}
        isLoading={isPending}
        editData={createdAgent}
        createdApiKey={createdAgent?.api_key ?? null}
      />
    </nldd-container>
  );
}
