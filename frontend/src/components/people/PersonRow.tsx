import { NlddListItemButton } from '@/components/nldd/NlddLink';
import { PersonAvatar } from '@/components/people/PersonAvatar';
import { functieVan } from '@/types';
import type { Person } from '@/types';
import { richTextToPlain } from '@/utils/richtext';
import { kort } from '@/utils/tekst';
import { afwijkendDienstverband } from '@/utils/dienstverband';

interface PersonRowProps {
  person: Person;
  onClick: () => void;
  /** Shown before the function, such as "Manager". */
  role?: string;
}

/** One person in a list on a phone: who, what they do, and the whole row opens the rest. */
export function PersonRow({ person, onClick, role }: PersonRowProps) {
  const what = person.is_agent
    ? ['Agent', person.description ? kort(richTextToPlain(person.description), 80) : null]
    : [role, functieVan(person), afwijkendDienstverband(person)];
  // "Coördinator · Coördinator" says nothing twice.
  const details = [...new Set(what.filter(Boolean))].join(' · ');
  return (
    <NlddListItemButton onClick={onClick}>
      <nldd-cell>
        <PersonAvatar person={person} />
      </nldd-cell>
      <nldd-spacer-cell size="12" />
      <nldd-text-cell text={person.naam} {...(details ? { 'supporting-text': details } : {})} />
      <nldd-spacer-cell size="8" />
      <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />
    </NlddListItemButton>
  );
}
