import { useState } from 'react';
import type { OrgPlaatVergelijking } from '@/api/orgplaten';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { Input } from '@/components/common/Input';
import { Modal } from '@/components/common/Modal';
import { Select } from '@/components/common/Select';
import { useFormCheck } from '@/hooks/useFormCheck';
import { formatOrganisatieType } from '@/types';
import { todayIso } from './vandaag';

const SOORTEN = ['directoraat_generaal', 'directie', 'dienst', 'bureau', 'afdeling', 'cluster', 'team'];

interface NieuweEenheidModalProps {
  vak: OrgPlaatVergelijking['onbekend'][number];
  bezig: boolean;
  onSluit: () => void;
  onMaak: (eenheid: { node_id: string; naam: string; type: string }, per: string) => void;
}

/** Make the eenheid that a box stands for, under the box around it. */
export function NieuweEenheidModal({ vak, bezig, onSluit, onMaak }: NieuweEenheidModalProps) {
  const [naam, setNaam] = useState(vak.label);
  const [type, setType] = useState(vak.type_voorstel);
  const [per, setPer] = useState(todayIso());
  const { errors, check } = useFormCheck({
    naam: !naam.trim() && 'Een naam moet ingevuld zijn.',
    per: !per ? 'Een datum moet ingevuld zijn.' : per > todayIso() && 'De datum moet vandaag of eerder zijn.',
  });
  return (
    <Modal
      form
      open
      placement="right"
      size="sm"
      dismissText="Annuleer"
      title="Nieuwe eenheid"
      onClose={onSluit}
      footer={
        <FormModalFooter
          submitLabel="Maak eenheid aan"
          isLoading={bezig}
          onSubmit={() => check() && onMaak({ node_id: vak.node_id, naam: naam.trim(), type }, per)}
        />
      }
    >
      <nldd-container gap="16">
        <nldd-text size="sm" color="secondary"><p>{`Komt onder ${vak.onder?.pad ?? ''}.`}</p></nldd-text>
        <Input label="Naam" required value={naam} error={errors.naam} onChange={(e) => setNaam(e.target.value)} />
        <Select
          label="Soort"
          required
          value={type}
          onChange={(e) => setType(e.target.value)}
          options={SOORTEN.map((value) => ({ value, label: formatOrganisatieType(value) }))}
        />
        <Input label="Bestaat sinds" type="date" required value={per} error={errors.per} onChange={(e) => setPer(e.target.value)} />
      </nldd-container>
    </Modal>
  );
}
