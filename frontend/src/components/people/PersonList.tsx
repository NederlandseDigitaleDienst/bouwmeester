import { useState } from 'react';
import { PersonRow } from './PersonRow';
import { useFirstRows } from '@/hooks/useFirstRows';
import { MeerTonen } from '@/components/common/MeerTonen';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import type { Person } from '@/types';
import { PageToolbar } from '@/components/common/PageToolbar';

interface PersonListProps {
  people: Person[];
  isLoading: boolean;
  onAdd: () => void;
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

  const { shown, hasMore, auto, showMore } = useFirstRows(filteredPeople);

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
        add={{ text: 'Persoon toevoegen', onClick: onAdd }}
      />

      {filteredPeople.length > 0 ? (
        <nldd-list accessible-label="Personen">
          {shown.map((person) => (
            <PersonRow key={person.id} person={person} />
          ))}
        </nldd-list>
      ) : (
        <EmptyState
          icon="users"
          title="Geen personen gevonden"
          description={
            searchQuery
              ? `Geen resultaten voor "${searchQuery}".`
              : 'Er zijn nog geen personen geregistreerd.'
          }
        />
      )}
      {hasMore && <MeerTonen zichtbaar={shown.length} totaal={filteredPeople.length} wat="personen" auto={auto} onMeer={showMore} />}
    </nldd-container>
  );
}
