import { useState } from 'react';
import { errorDetail } from '@/api/client';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { Input } from '@/components/common/Input';
import { Modal } from '@/components/common/Modal';
import { useFormCheck } from '@/hooks/useFormCheck';
import { useNieuweOrgplaat } from '@/hooks/useOrgplaten';

const MAANDEN = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

/** "2027-01-15" as it stands in the bar with versions: "15 jan 2027". */
function navNaam(peildatum: string): string {
  const [jaar, maand, dag] = peildatum.split('-').map(Number);
  return `${dag} ${MAANDEN[maand - 1]} ${jaar}`;
}

interface NieuwePlaatModalProps {
  onClose: () => void;
  onMade: (slug: string) => void;
}

/** Start a new dated plate: a copy of the newest one, which then stands still. */
export function NieuwePlaatModal({ onClose, onMade }: NieuwePlaatModalProps) {
  const nieuw = useNieuweOrgplaat();
  const [peildatum, setPeildatum] = useState('');
  const [titel, setTitel] = useState('');
  const [fout, setFout] = useState('');
  const { errors, check } = useFormCheck({
    peildatum: !peildatum && 'Een peildatum moet ingevuld zijn.',
    titel: !titel.trim() && 'Een titel moet ingevuld zijn.',
  });

  const maak = async () => {
    if (!check()) return;
    setFout('');
    try {
      await nieuw.mutateAsync({ slug: peildatum, peildatum, nav: navNaam(peildatum), titel: titel.trim() });
      onMade(peildatum);
    } catch (e) {
      setFout(errorDetail(e) || 'Aanmaken is niet gelukt.');
    }
  };

  return (
    <Modal
      open
      form
      onClose={onClose}
      title="Nieuwe gedateerde plaat"
      dismissText="Annuleer"
      footer={<FormModalFooter onSubmit={maak} submitLabel="Maak plaat" isLoading={nieuw.isPending} />}
    >
      <nldd-container gap="16">
        <nldd-text size="sm" color="secondary">
          <p>Begint als kopie van de nieuwste plaat. Die staat daarna stil, met de teams en mensen van dat moment. De nieuwe volgt de organisatie.</p>
        </nldd-text>
        <Input label="Peildatum" type="date" required value={peildatum} onChange={(e) => setPeildatum(e.target.value)} error={errors.peildatum} />
        <Input label="Titel" required value={titel} onChange={(e) => setTitel(e.target.value)} error={errors.titel} />
        {fout && <nldd-banner variant="critical" size="sm" text={fout} />}
      </nldd-container>
    </Modal>
  );
}
