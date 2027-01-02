import { useState } from 'react';
import { CreatableSelect, type SelectOption } from './CreatableSelect';
import { FormModalFooter } from './FormModalFooter';
import { Modal } from './Modal';
import { Select } from './Select';
import { useFormCheck } from '@/hooks/useFormCheck';

interface KiesVensterProps {
  /** "Persoon toevoegen". */
  title: string;
  /** What is chosen: "Persoon". */
  label: string;
  placeholder: string;
  options: SelectOption[];
  /** What to say when nothing was chosen. */
  verplicht: string;
  /** With a role next to it; the first one is chosen from the start. */
  rollen?: { value: string; label: string }[];
  uitleg?: string;
  loading: boolean;
  onClose: () => void;
  /** Closes by itself once `onAdd` succeeds. */
  onAdd: (id: string, rol: string) => Promise<unknown>;
}

/** Adds one existing thing to a list, with a role where the list has roles. */
export function KiesVenster({ title, label, placeholder, options, verplicht, rollen, uitleg, loading, onClose, onAdd }: KiesVensterProps) {
  const [id, setId] = useState('');
  const [rol, setRol] = useState(rollen?.[0]?.value ?? '');
  const { errors, check } = useFormCheck({ keuze: !id && verplicht });

  const save = async () => {
    if (!check()) return;
    try {
      await onAdd(id, rol);
      onClose();
    } catch {
      // The mutation said why; what was chosen stays.
    }
  };

  return (
    <Modal
      form
      open
      onClose={onClose}
      dismissText="Annuleer"
      title={title}
      size="sm"
      footer={<FormModalFooter onSubmit={save} submitLabel="Voeg toe" isLoading={loading} />}
    >
      <nldd-form>
        <form noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <nldd-container gap="16">
            <CreatableSelect
              label={label}
              value={id}
              onChange={setId}
              options={options}
              placeholder={placeholder}
              required
              error={errors.keuze}
            />
            {rollen && <Select label="Rol" value={rol} onChange={(e) => setRol(e.target.value)} options={rollen} required />}
            {uitleg && <nldd-text size="sm" color="secondary"><p>{uitleg}</p></nldd-text>}
          </nldd-container>
        </form>
      </nldd-form>
    </Modal>
  );
}
