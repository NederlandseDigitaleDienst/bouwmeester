import { useState } from 'react';
import { PersonRow } from './PersonRow';
import { Lijst } from '@/components/common/LijstRij';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { LijstLeeg } from '@/components/common/LijstLeeg';
import type { Person } from '@/types';
import { PageToolbar } from '@/components/common/PageToolbar';

interface PersonListProps {
  people: Person[];
  isLoading: boolean;
  /** Left out for someone who may not add people. */
  onAdd?: () => void;
}

export function PersonList({ people, isLoading, onAdd }: PersonListProps) {
  const [searchQuery, setSearchQuery] = useState('');

  const filteredPeople = people.filter((person) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      person.naam.toLowerCase().includes(q) ||
      person.default_email?.toLowerCase().includes(q) ||
      person.email?.toLowerCase().includes(q) ||
      person.emails?.some((e) => e.email.toLowerCase().includes(q)) ||
      person.default_phone?.toLowerCase().includes(q) ||
      person.functie?.toLowerCase().includes(q) ||
      person.description?.toLowerCase().includes(q)
    );
  });

  if (isLoading) {
    return (
      <nldd-container padding-block="48">
        <LoadingSpinner />
      </nldd-container>
    );
  }

  return (
    <nldd-container gap="16">
      <PageToolbar
        search={{ value: searchQuery, onChange: setSearchQuery, label: 'Zoek in personen' }}
        found={filteredPeople.length === 1 ? '1 persoon' : `${filteredPeople.length} personen`}
        add={onAdd && { text: 'Nieuwe persoon', onClick: onAdd }}
      />

      {filteredPeople.length > 0 ? (
        <Lijst rijen={filteredPeople} wat="personen" label="Personen">
          {(person) => <PersonRow key={person.id} person={person} details={[person.default_email || person.email]} />}
        </Lijst>
      ) : (
        <LijstLeeg wat="personen" icon="users" gefilterd={!!searchQuery} />
      )}
    </nldd-container>
  );
}
