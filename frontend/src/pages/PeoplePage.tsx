import { usePhoneAction } from '@/hooks/usePhoneAction';
import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PersonList } from '@/components/people/PersonList';
import { PersonEditForm } from '@/components/people/PersonEditForm';
import { PersonContact } from '@/components/people/PersonContact';
import { LoadError } from '@/components/common/LoadError';
import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { useLastValue } from '@/hooks/useLastValue';
import { useUrlSheet } from '@/hooks/useUrlSheet';
import { usePeople } from '@/hooks/usePeople';
import { usePersonFormSubmit } from '@/hooks/usePersonFormSubmit';
import type { Person } from '@/types';

export function PeoplePage() {
  const isPhone = useIsPhone();
  const [searchParams, setSearchParams] = useSearchParams();
  const sheet = useUrlSheet();
  const [showForm, setShowForm] = useState(false);
  const [editPerson, setEditPerson] = useState<Person | null>(null);
  const [createdApiKey, setCreatedApiKey] = useState<string | null>(null);

  const { data: people = [], isLoading, isLoadingError, refetch } = usePeople({ refetchInterval: 60_000 });

  // On a phone ?person={id} is the open contact sheet; elsewhere it is a link
  // that opens the form once.
  const sheetPerson = isPhone ? people.find((p) => p.id === sheet.params.get('person')) : undefined;
  const shownPerson = useLastValue(sheetPerson);
  useEffect(() => {
    if (isPhone) return;
    const personParam = searchParams.get('person');
    if (personParam && people.length > 0) {
      const match = people.find((p) => p.id === personParam);
      if (match) {
        setEditPerson(match);
        setShowForm(true);
      }
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams, people, isPhone]);

  const { handleSubmit: handleFormSubmit, isPending } = usePersonFormSubmit(
    () => {
      setShowForm(false);
      setCreatedApiKey(null);
    },
    (person) => {
      // Capture one-time API key from agent creation response
      if (person.api_key && person.is_agent) {
        setCreatedApiKey(person.api_key);
        setEditPerson(person);
      }
    },
  );

  const handleAddPerson = () => {
    setEditPerson(null);
    setCreatedApiKey(null);
    setShowForm(true);
  };

  const handleEditPerson = (person: Person) => {
    setEditPerson(person);
    setCreatedApiKey(null);
    setShowForm(true);
  };

  usePhoneAction('Persoon toevoegen', handleAddPerson);

  return (
    <nldd-container gap="24">
      {/* Page header */}
      {!isPhone && (
        <nldd-container layout="row" gap="12">
          <nldd-container grow width="0" vertical-alignment="center">
            <nldd-text color="secondary"><p>Overzicht van alle betrokken personen.</p></nldd-text>
          </nldd-container>
          <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
            <NlddButton text="Persoon toevoegen" startIcon="plus" onClick={handleAddPerson} />
          </nldd-container>
        </nldd-container>
      )}

      {/* People list */}
      {isLoadingError ? (
        <LoadError what="De personen" onRetry={refetch} />
      ) : (
        <PersonList
          people={people}
          isLoading={isLoading}
          onPersonClick={isPhone ? (person) => sheet.push('person', person.id) : handleEditPerson}
        />
      )}

      {isPhone && (
        <Modal
          open={!!sheetPerson}
          onClose={() => sheet.close('person')}
          title={shownPerson?.naam ?? ''}
          placement="right"
          toolbar={
            <NlddIconButton
              slot="toolbar"
              icon="pencil"
              accessibleLabel="Bewerken"
              onClick={() => shownPerson && handleEditPerson(shownPerson)}
            />
          }
        >
          {shownPerson && <PersonContact key={shownPerson.id} person={shownPerson} showPlacementActions />}
        </Modal>
      )}

      {/* Create/Edit person form */}
      <PersonEditForm
        open={showForm}
        onClose={() => {
          setShowForm(false);
          setCreatedApiKey(null);
        }}
        onSubmit={handleFormSubmit}
        isLoading={isPending}
        editData={editPerson}
        createdApiKey={createdApiKey}
      />
    </nldd-container>
  );
}
