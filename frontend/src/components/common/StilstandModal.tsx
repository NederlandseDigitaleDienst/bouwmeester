import { useCallback, useRef, useState } from 'react';

import { Input } from '@/components/common/Input';
import { Modal } from '@/components/common/Modal';
import { Select } from '@/components/common/Select';
import { NlddButton } from '@/components/nldd/NlddButton';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import type { StilstandDoor } from '@/types';
import { todayISO } from '@/utils/dates';
import type { StilstandSoort } from './stilstand';

export interface StilstandInvoer {
  reden: string;
  door: StilstandDoor;
  /** Alleen bij de koelkast gevuld. */
  verwacht_terug: string;
}

interface Props {
  soort: StilstandSoort;
  /** Wat er stilgezet wordt, voor de teksten. */
  wat: 'casus' | 'lead';
  /** De naam boven het venster. */
  naam: string;
  /** Staat hij er al in, dan werk je hier de gegevens bij. */
  al?: boolean;
  begin?: { reden?: string | null; door?: StilstandDoor | null; verwacht_terug?: string | null };
  /** Een extra zin boven de velden. */
  uitleg?: string;
  /** Lukt het niet, dan gooit deze een fout en blijft het venster open. */
  onOpslaan: (invoer: StilstandInvoer) => Promise<unknown>;
  onClose: () => void;
}

const DOOR_OPTIES: { value: StilstandDoor | ''; label: string }[] = [
  { value: '', label: 'Kies wiens keuze' },
  { value: 'ons', label: 'Van ons' },
  { value: 'organisatie', label: 'Van de organisatie' },
];

/**
 * In de koelkast zetten of afwijzen, voor een lead en voor een casus. Alles
 * is verplicht: wiens keuze het is, waarom, en bij de koelkast wanneer hij er
 * naar verwachting weer uit komt. Zo ziet iedereen dat op het kaartje.
 */
export function StilstandModal({ soort, wat, naam, al = false, begin, uitleg, onOpslaan, onClose }: Props) {
  const koelkast = soort === 'koelkast';
  const [door, setDoor] = useState<StilstandDoor | ''>(begin?.door ?? '');
  const [reden, setReden] = useState(begin?.reden ?? '');
  const [terug, setTerug] = useState(begin?.verwacht_terug ?? '');
  const [geprobeerd, setGeprobeerd] = useState(false);
  const [bezig, setBezig] = useState(false);

  const doorFout = !door ? 'Kies wiens keuze het is.' : null;
  const redenFout = !reden.trim() ? `Zeg waarom de ${wat} ${koelkast ? 'in de koelkast gaat' : 'wordt afgewezen'}.` : null;
  const terugFout = !koelkast
    ? null
    : !terug
      ? 'Kies wanneer je verwacht dat hij er weer uit komt.'
      : terug < todayISO()
        ? 'Die datum is al voorbij.'
        : null;

  const opslaan = async () => {
    setGeprobeerd(true);
    if (!door || redenFout || terugFout) return;
    setBezig(true);
    try {
      await onOpslaan({ reden: reden.trim(), door, verwacht_terug: koelkast ? terug : '' });
      onClose();
    } catch {
      // de melding is al getoond; het venster blijft open
      setBezig(false);
    }
  };

  const titel = koelkast ? (al ? 'Koelkast bijwerken' : 'In de koelkast') : al ? 'Afwijzing bijwerken' : 'Afwijzen';
  const knop = al ? 'Opslaan' : koelkast ? 'In de koelkast zetten' : 'Afwijzen';

  return (
    <Modal
      form
      open
      onClose={onClose}
      title={titel}
      entityLabel={naam}
      closeable={!bezig}
      footer={
        <>
          <NlddButton variant="secondary" onClick={onClose} text="Annuleren" disabled={bezig} />
          <NlddButton onClick={() => void opslaan()} loading={bezig} text={knop} />
        </>
      }
    >
      <nldd-container gap="16">
        {uitleg && (
          <nldd-text size="sm" color="secondary">
            <p>{uitleg}</p>
          </nldd-text>
        )}
        <Select
          label="Wiens keuze is het?"
          required
          options={DOOR_OPTIES}
          value={door}
          onChange={(e) => setDoor(e.target.value as StilstandDoor | '')}
          error={geprobeerd ? (doorFout ?? undefined) : undefined}
        />
        <RedenVeld
          label={koelkast ? 'Waarom gaat hij in de koelkast?' : 'Waarom wordt hij afgewezen?'}
          placeholder={
            koelkast
              ? 'Bijvoorbeeld: de partner heeft tot na de zomer geen tijd'
              : 'Bijvoorbeeld: past niet bij de focus van dit kwartaal'
          }
          value={reden}
          onChange={setReden}
          fout={geprobeerd ? redenFout : null}
        />
        {koelkast && (
          <Input
            type="date"
            label="Wanneer verwacht je dat hij er weer uit komt?"
            required
            value={terug}
            onChange={(e) => setTerug(e.target.value)}
            error={geprobeerd ? (terugFout ?? undefined) : undefined}
          />
        )}
      </nldd-container>
    </Modal>
  );
}

function RedenVeld({
  label,
  placeholder,
  value,
  onChange,
  fout,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  fout: string | null;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(
    ref,
    'input',
    useCallback((e: Event) => onChange(eventValue(e)), [onChange]),
  );
  return (
    <nldd-form-field label={label}>
      <nldd-multi-line-text-field
        ref={ref}
        value={value}
        rows={3}
        maxlength={2000}
        placeholder={placeholder}
        width="full"
        {...(fout ? { invalid: true as const } : {})}
      />
      {fout && <nldd-text size="sm" color="critical"><p>{fout}</p></nldd-text>}
    </nldd-form-field>
  );
}
