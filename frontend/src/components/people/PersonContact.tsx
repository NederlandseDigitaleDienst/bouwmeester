import { useState } from 'react';
import { SendMessageModal } from '@/components/common/SendMessageModal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { PersonAvatar } from '@/components/people/PersonAvatar';
import { PersonDetails } from '@/components/people/PersonDetails';
import { formatFunctie } from '@/types';
import type { Person } from '@/types';
import { richTextToPlain } from '@/utils/richtext';

interface PersonContactProps {
  person: Person;
  showPlacementActions?: boolean;
}

/** A person as a contact page, for the sheet on a phone. The name is the sheet's title. */
export function PersonContact({ person, showPlacementActions }: PersonContactProps) {
  const [messageOpen, setMessageOpen] = useState(false);
  const email = person.default_email || person.email;
  const what = person.is_agent
    ? person.description && richTextToPlain(person.description)
    : [formatFunctie(person.functie), person.expertise].filter(Boolean).join(' · ');

  return (
    <nldd-container gap="24">
      <nldd-container layout="row" gap="12" vertical-alignment="center">
        <PersonAvatar person={person} size="48" />
        <nldd-container grow width="0">
          <nldd-text color="secondary">
            <p>{what || 'Geen functie bekend'}</p>
          </nldd-text>
        </nldd-container>
      </nldd-container>

      <nldd-button-group orientation="horizontal" width="full">
        <NlddButton
          text={person.is_agent ? 'Prompt' : 'Bericht'}
          startIcon={person.is_agent ? 'terminal' : 'message-rectangle-text'}
          onClick={() => setMessageOpen(true)}
        />
        {person.default_phone && (
          <nldd-button appearance="secondary" start-icon="phone-horn" text="Bellen" href={`tel:${person.default_phone}`} />
        )}
        {email && (
          <nldd-button appearance="secondary" start-icon="envelope" text="Mailen" href={`mailto:${email}`} />
        )}
      </nldd-button-group>

      <nldd-container>
        <PersonDetails person={person} showPlacementActions={showPlacementActions} />
      </nldd-container>

      <SendMessageModal open={messageOpen} onClose={() => setMessageOpen(false)} recipient={person} />
    </nldd-container>
  );
}
