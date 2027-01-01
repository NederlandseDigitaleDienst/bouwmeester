import { useCallback, useRef, useState } from 'react';

import { Modal } from '@/components/common/Modal';
import { Select } from '@/components/common/Select';
import { NlddButton } from '@/components/nldd/NlddButton';
import { eventValue, orUndef, useNlddEvent } from '@/components/nldd/events';
import { UITKOMST_LABELS, type Stilstand, type StilstandDoor, type Uitkomst } from '@/types';

interface Props {
  /** De titel van de lead. */
  naam: string;
  /** Is hij al gesloten, dan werk je hier bij wat eruit kwam. */
  al?: boolean;
  begin?: Partial<Stilstand>;
  /** Lukt het niet, dan gooit deze een fout en blijft het venster open. */
  onOpslaan: (stilstand: Stilstand) => Promise<unknown>;
  onClose: () => void;
}

const DOOR_OPTIES: { value: StilstandDoor | ''; label: string }[] = [
  { value: '', label: 'Niet ingevuld' },
  { value: 'ons', label: 'Van ons' },
  { value: 'organisatie', label: 'Van de organisatie' },
];

/** Een lead sluiten: wat kwam eruit? Alles mag leeg blijven. */
export function LeadSluitenModal({ naam, al = false, begin, onOpslaan, onClose }: Props) {
  const [uitkomst, setUitkomst] = useState<Uitkomst | ''>(begin?.uitkomst ?? '');
  const [reden, setReden] = useState(begin?.reden ?? '');
  const [door, setDoor] = useState<StilstandDoor | ''>(begin?.door ?? '');
  const [bezig, setBezig] = useState(false);

  const groep = useRef<HTMLElement>(null);
  useNlddEvent(groep, 'change', useCallback((e: Event) => setUitkomst(eventValue(e) as Uitkomst), []));
  const veld = useRef<HTMLElement>(null);
  useNlddEvent(veld, 'input', useCallback((e: Event) => setReden(eventValue(e)), []));

  const opslaan = async () => {
    setBezig(true);
    try {
      await onOpslaan({
        ...(uitkomst ? { uitkomst } : {}),
        ...(reden.trim() ? { reden: reden.trim() } : {}),
        ...(door ? { door } : {}),
      });
      onClose();
    } catch {
      // de melding is al getoond; het venster blijft open
      setBezig(false);
    }
  };

  return (
    <Modal
      form
      dismissText="Annuleer"
      open
      onClose={onClose}
      title={al ? 'Uitkomst bijwerken' : 'Lead sluiten'}
      entityLabel={naam}
      closeable={!bezig}
      footer={<NlddButton onClick={() => void opslaan()} loading={bezig} text={al ? 'Bewaar' : 'Sluit lead'} />}
    >
      <nldd-container gap="16">
        <nldd-form-field label="Wat kwam eruit?" optional>
          <nldd-radio-button-group ref={groep} name="uitkomst">
            {Object.entries(UITKOMST_LABELS).map(([value, label]) => (
              <nldd-radio-button-field key={value} value={value} label={label} checked={orUndef(uitkomst === value)} />
            ))}
          </nldd-radio-button-group>
        </nldd-form-field>
        <nldd-form-field label="Toelichting" optional>
          <nldd-multi-line-text-field
            ref={veld}
            value={reden}
            rows={2}
            maxlength={2000}
            placeholder="Bijvoorbeeld: opgepakt door de gemeente zelf"
            width="full"
          />
        </nldd-form-field>
        <Select
          label="Wiens keuze was het?"
          options={DOOR_OPTIES}
          value={door}
          onChange={(e) => setDoor(e.target.value as StilstandDoor | '')}
        />
      </nldd-container>
    </Modal>
  );
}
