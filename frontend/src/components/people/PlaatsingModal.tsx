import { useState } from 'react';
import { CascadingOrgSelect } from '@/components/common/CascadingOrgSelect';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useFormCheck } from '@/hooks/useFormCheck';
import { useAddPersonOrganisatie, usePersonOrganisaties, useUpdatePersonOrganisatie } from '@/hooks/usePeople';
import type { Person, PersonOrganisatie } from '@/types';
import { bestaandePlaatsing, nieuwePlaatsing, plaatsingData, plaatsingFouten } from './plaatsing';
import { PlaatsingVelden } from './PlaatsingVelden';

interface PlaatsingModalProps {
  open: boolean;
  onClose: () => void;
  person: Pick<Person, 'id' | 'naam'> & { is_agent?: boolean };
  /** The placement to change. Without one this makes a new one. */
  plaatsing?: PersonOrganisatie | null;
  /** Where a new one goes, when that is known already. */
  eenheid?: { id: string; naam: string } | null;
}

/** Place someone in an eenheid, or change how and how long they work there. */
export function PlaatsingModal({ open, onClose, person, plaatsing, eenheid }: PlaatsingModalProps) {
  const { data: andere, isLoading } = usePersonOrganisaties(open && !plaatsing ? person.id : null);
  const waar = plaatsing?.organisatie_eenheid_naam ?? eenheid?.naam;
  const titel = plaatsing ? 'Plaatsing bewerken' : waar ? `${person.naam} toevoegen` : 'Plaatsing toevoegen';

  // The form starts from the other placements, so it waits for them.
  if (open && isLoading) {
    return (
      <Modal open onClose={onClose} title={titel} dismissText="Annuleer">
        <LoadingSpinner size="sm" />
      </Modal>
    );
  }
  return open ? (
    <PlaatsingForm
      key={plaatsing?.id ?? eenheid?.id ?? 'nieuw'}
      onClose={onClose}
      person={person}
      plaatsing={plaatsing}
      eenheid={eenheid}
      titel={titel}
      waar={waar}
      andere={andere}
    />
  ) : null;
}

function PlaatsingForm({ onClose, person, plaatsing, eenheid, titel, waar, andere }: Omit<PlaatsingModalProps, 'open'> & {
  titel: string;
  waar?: string;
  andere?: PersonOrganisatie[];
}) {
  const [waarden, setWaarden] = useState(() => (plaatsing ? bestaandePlaatsing(plaatsing) : nieuwePlaatsing(andere)));
  const [eenheidId, setEenheidId] = useState(eenheid?.id ?? '');
  const add = useAddPersonOrganisatie();
  const update = useUpdatePersonOrganisatie();
  const { errors, check } = useFormCheck({
    eenheid: !plaatsing && !eenheidId && 'Een eenheid moet gekozen zijn.',
    ...plaatsingFouten(waarden),
  });

  const submit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!check()) return;
    const data = plaatsingData(waarden);
    // Only close on success: a refusal leaves what was filled in.
    if (plaatsing) {
      update.mutate({ personId: person.id, placementId: plaatsing.id, data }, { onSuccess: onClose });
    } else {
      add.mutate({ personId: person.id, data: { ...data, organisatie_eenheid_id: eenheidId } }, { onSuccess: onClose });
    }
  };

  return (
    <Modal
      form
      open
      onClose={onClose}
      title={titel}
      dismissText="Annuleer"
      footer={
        <NlddButton text={plaatsing ? 'Bewaar' : 'Voeg toe'} onClick={submit} loading={add.isPending || update.isPending} />
      }
    >
      <nldd-form>
        <form noValidate onSubmit={submit}>
          <nldd-container gap="16">
            {waar ? (
              <nldd-text color="secondary"><p>{plaatsing ? `${person.naam} bij ${waar}` : waar}</p></nldd-text>
            ) : (
              <CascadingOrgSelect label="Werkt bij" value={eenheidId} onChange={setEenheidId} allowCreate={false} error={errors.eenheid} />
            )}
            <PlaatsingVelden eenheidId={plaatsing?.organisatie_eenheid_id ?? eenheidId} agent={person.is_agent} value={waarden} onChange={setWaarden} errors={errors} />
          </nldd-container>
        </form>
      </nldd-form>
    </Modal>
  );
}
