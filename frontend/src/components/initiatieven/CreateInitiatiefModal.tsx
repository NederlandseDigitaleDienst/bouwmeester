import { useState } from 'react';
import { Modal } from '@/components/common/Modal';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { useCreateInitiatief } from '@/hooks/useInitiatieven';
import { INITIATIEF_COLORS } from '@/types';
import type { InitiatiefCreate, InitiatiefListItem } from '@/types';
import { InitiatiefKleurPicker } from './InitiatiefKleurPicker';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useFormCheck } from '@/hooks/useFormCheck';
import { Input } from '@/components/common/Input';

const EMPTY: InitiatiefCreate = { naam: '', beschrijving: '', kleur: INITIATIEF_COLORS[0] };

export function CreateInitiatiefModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (initiatief: InitiatiefListItem | { id: string }) => void;
}) {
  const createInitiatief = useCreateInitiatief();
  const [form, setForm] = useState<InitiatiefCreate>(EMPTY);

  const { errors, check } = useFormCheck({ naam: !form.naam.trim() && 'Een naam moet ingevuld zijn.' });

  const handleCreate = async () => {
    if (!check()) return;
    const result = await createInitiatief.mutateAsync(form);
    onCreated(result);
  };

  return (
    <Modal
      form
      dismissText="Annuleer"
      open
      onClose={onClose}
      title="Nieuw initiatief"
      size="sm"
      footer={
        <NlddButton
            onClick={handleCreate}
            loading={createInitiatief.isPending}
            text="Maak aan"
          />
      }
    >
      <nldd-container gap="16">
        <Input
          label="Naam"
          value={form.naam}
          onChange={(e) => setForm((f) => ({ ...f, naam: e.target.value }))}
          placeholder="Naam van het initiatief"
          required
          autoFocus
          error={errors.naam}
        />
        <RichTextFormField
          label="Beschrijving"
          value={form.beschrijving || ''}
          onChange={(value) => setForm((f) => ({ ...f, beschrijving: value }))}
          rows={3}
          placeholder="Korte beschrijving..."
        />
        <nldd-form-field label="Kleur">
          <InitiatiefKleurPicker value={form.kleur} onChange={(kleur) => setForm((f) => ({ ...f, kleur }))} />
        </nldd-form-field>
      </nldd-container>
    </Modal>
  );
}
