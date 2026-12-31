import { useState } from 'react';
import { BASE_URL } from '@/api/client';
import { Input } from '@/components/common/Input';
import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useCreateApiKey } from '@/hooks/useApiKeys';
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard';
import { useFormCheck } from '@/hooks/useFormCheck';
import { formatDateLong } from '@/utils/dates';

/** Makes a key, and then shows it: this is the only time that can be done. */
export function ApiKeyModal({ onClose }: { onClose: () => void }) {
  const [naam, setNaam] = useState('');
  const create = useCreateApiKey();
  const { copied, copy } = useCopyToClipboard();
  const [copyFailed, setCopyFailed] = useState(false);
  const { errors, check } = useFormCheck({ naam: !naam.trim() && 'Een naam moet ingevuld zijn.' });
  const created = create.data;

  if (created) {
    return (
      <Modal
        open
        onClose={onClose}
        title="Bewaar je API-sleutel"
        size="sm"
        footer={
          <NlddButton
            text={copied ? 'Gekopieerd' : 'Kopieer sleutel'}
            startIcon={copied ? 'check-mark' : 'copy'}
            onClick={async () => setCopyFailed(!(await copy(created.api_key)))}
          />
        }
      >
        <nldd-container gap="16">
          <nldd-banner
            variant="warning"
            size="sm"
            text="Je ziet deze sleutel maar één keer"
            supporting-text="Wie hem heeft, leest mee met jouw rechten. Bewaar hem in een wachtwoordkluis en stuur hem niet door."
          />
          <nldd-form-field label={created.naam}>
            <nldd-password-field
              readonly
              value={created.api_key}
              masked={!copyFailed}
              accessible-label="API-sleutel"
              translations={{
                'components.password-field.show-accessible-label': 'Toon API-sleutel',
                'components.password-field.hide-accessible-label': 'Verberg API-sleutel',
              }}
            />
          </nldd-form-field>
          {copyFailed && (
            <nldd-banner variant="critical" size="sm" text="Kopiëren lukte niet. Selecteer de sleutel en kopieer hem zelf." />
          )}
          <nldd-text size="sm" color="secondary">
            <p>
              Je programma stuurt hem mee in de header Authorization, als Bearer, naar {BASE_URL || window.location.origin}.
              Hij werkt tot {formatDateLong(created.expires_at)}.
            </p>
          </nldd-text>
        </nldd-container>
      </Modal>
    );
  }

  const submit = () => {
    if (check() && !create.isPending) create.mutate(naam.trim());
  };

  return (
    <Modal
      form
      dismissText="Annuleer"
      open
      onClose={onClose}
      title="Nieuwe API-sleutel"
      size="sm"
      footer={<NlddButton text="Maak aan" loading={create.isPending} onClick={submit} />}
    >
      <Input
        label="Waarvoor is hij?"
        value={naam}
        onChange={(e) => setNaam(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit();
        }}
        helperText="De naam van je programma, zodat je de sleutel later herkent."
        maxLength={100}
        required
        autoFocus
        error={errors.naam}
      />
    </Modal>
  );
}
