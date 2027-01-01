import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { AfterPaint } from '@/components/common/AfterPaint';
import { LoadError } from '@/components/common/LoadError';
import { DetailVenster } from '@/components/common/DetailVenster';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { SendMessageModal } from '@/components/common/SendMessageModal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { PersonAvatar } from '@/components/people/PersonAvatar';
import { PersonDetails } from '@/components/people/PersonDetails';
import { PersonEditForm } from '@/components/people/PersonEditForm';
import { useLastValue } from '@/hooks/useLastValue';
import { usePerson, usePersonOrganisaties } from '@/hooks/usePeople';
import { usePersonFormSubmit } from '@/hooks/usePersonFormSubmit';
import { functieVan } from '@/types';
import type { Person } from '@/types';

interface PersonDetailModalProps {
  personId: string | null;
  open: boolean;
  onClose: () => void;
  /** On the page that has it in the address: beside the list where there is room, and the way back. */
  inAdres?: { kolom: boolean; terugNaar?: string; onTerug: () => void };
}

/**
 * The card of a person: the one place that shows who someone is, wherever
 * their name was clicked. What it holds and offers depends on who looks: the
 * photo comes from `useZichtbareFotos`, the rest from the routes of the person.
 */
export function PersonDetailModal({ personId, open, onClose, inAdres }: PersonDetailModalProps) {
  const id = useLastValue(personId) ?? null;
  const { data: person, isLoading, error, refetch } = usePerson(id);
  const navigate = useNavigate();
  // As it was when the form opened: an address added there fetches the person
  // again, and that must not undo what is being typed.
  const [editing, setEditing] = useState<Person | null>(null);
  const { handleSubmit, isPending } = usePersonFormSubmit(() => setEditing(null));
  const goTo = (path: string) => {
    // In the address it closes by leaving, and is open again on the way back.
    if (!inAdres) onClose();
    navigate(path);
  };
  const [placing, setPlacing] = useState<string | null>(null);
  const notFound = error instanceof ApiError && error.status === 404;

  return (
    <>
      <DetailVenster
        id={id}
        open={open}
        onClose={onClose}
        {...inAdres}
        soort={person?.is_agent ? 'Agent' : 'Persoon'}
        titel={person?.naam}
        laden={isLoading}
        link={`/people?person=${id}`}
        onBewerken={person?.can_edit ? () => setEditing(person) : undefined}
        toevoegen={person?.can_place ? [{ text: 'Team', icon: 'users', onSelect: () => setPlacing(person.id) }] : []}
        fout={notFound ? undefined : <LoadError what="De gegevens van deze persoon" onRetry={refetch} />}
      >
        {person && <PersonCard key={person.id} person={person} onGoTo={goTo} onClose={onClose} placing={placing === person.id} onPlaced={() => setPlacing(null)} />}
      </DetailVenster>
      {editing && (
        <PersonEditForm
          open
          onClose={() => setEditing(null)}
          onSubmit={handleSubmit}
          isLoading={isPending}
          editData={editing}
        />
      )}
    </>
  );
}

interface PersonCardProps {
  person: Person;
  onGoTo: (path: string) => void;
  onClose: () => void;
  /** The form for a new team is open. */
  placing: boolean;
  onPlaced: () => void;
}

function PersonCard({ person, onGoTo, onClose, placing, onPlaced }: PersonCardProps) {
  const [messageOpen, setMessageOpen] = useState(false);
  const email = person.default_email || person.email;
  // Without a function of their own, the one at their team, as in every list.
  const { data: plaatsingen } = usePersonOrganisaties(person.id);
  const functietitel = plaatsingen?.find((p) => p.functietitel)?.functietitel ?? undefined;
  const what = [functieVan({ functie: person.functie, functietitel }), person.expertise].filter(Boolean).join(' · ');

  return (
    <nldd-container gap="24">
      <nldd-container layout="row" gap="16" vertical-alignment="center">
        <PersonAvatar person={person} size="80" />
        <nldd-container grow width="0">
          {person.is_agent ? (
            <RichTextDisplay content={person.description} fallback="" />
          ) : (
            what && <nldd-text><p>{what}</p></nldd-text>
          )}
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
        {email && !person.is_agent && (
          <nldd-button appearance="secondary" start-icon="envelope" text="Mailen" href={`mailto:${email}`} />
        )}
      </nldd-button-group>

      <AfterPaint>
        <PersonDetails person={person} onGoTo={onGoTo} onClose={onClose} placing={placing} onPlaced={onPlaced} />
      </AfterPaint>

      <SendMessageModal open={messageOpen} onClose={() => setMessageOpen(false)} recipient={person} />
    </nldd-container>
  );
}
