import { useState } from 'react';
import { PersonCard } from './PersonCard';
import { PersonRow } from './PersonRow';
import { useFirstRows } from '@/hooks/useFirstRows';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { MeerTonen } from '@/components/common/MeerTonen';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { EmptyState } from '@/components/common/EmptyState';
import type { Person } from '@/types';
import { PageToolbar } from '@/components/common/PageToolbar';

interface PersonListProps {
  people: Person[];
  isLoading: boolean;
  onPersonClick?: (person: Person) => void;
  onAdd: () => void;
}

export function PersonList({ people, isLoading, onPersonClick, onAdd }: PersonListProps) {
  const isPhone = useIsPhone();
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

      {filteredPeople.length > 0 && isPhone ? (
        <nldd-list accessible-label="Personen">
          {shown.map((person) => (
            <PersonRow key={person.id} person={person} onClick={() => onPersonClick?.(person)} />
          ))}
        </nldd-list>
      ) : filteredPeople.length > 0 ? (
        <nldd-container layout="grid" column-count={3} sm-column-count={1} md-column-count={2} gap="16">
          {shown.map((person) => (
            <PersonCard key={person.id} person={person} onClick={onPersonClick} />
          ))}
        </nldd-container>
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
