import { useState } from 'react';
import { useWhitelist, useAddWhitelistEmail, useRemoveWhitelistEmail } from '@/hooks/useAdmin';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { InDelen } from '@/components/common/InDelen';
import { Modal } from '@/components/common/Modal';
import { PageToolbar } from '@/components/common/PageToolbar';
import { useUrlSheet } from '@/hooks/useUrlSheet';
import { AccessRequestHistory } from './AccessRequestManager';
import { ApiKeyManager } from './ApiKeyManager';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { LoadError } from '@/components/common/LoadError';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { useFormCheck } from '@/hooks/useFormCheck';
import { emailFout } from '@/utils/invoer';
import { Input } from '@/components/common/Input';

/** Who may log in, and behind the three dots the earlier requests and the API keys. */
export function WhitelistManager() {
  const sheet = useUrlSheet();
  const extra = sheet.params.get('toon');
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const { data: emails, isLoading, isLoadingError, refetch } = useWhitelist();
  const addEmail = useAddWhitelistEmail();
  const removeEmail = useRemoveWhitelistEmail();
  const [newEmail, setNewEmail] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; email: string } | null>(null);

  const { errors, check } = useFormCheck({
    email:
      (!newEmail.trim() && 'Een e-mailadres moet ingevuld zijn.') ||
      emailFout(newEmail),
  }, adding);

  const closeForm = () => {
    setNewEmail('');
    setAdding(false);
  };

  const handleAdd = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!check()) return;
    const trimmed = newEmail.trim();
    addEmail.mutate(trimmed, {
      onSuccess: closeForm,
    });
  };

  const handleDelete = (id: string) => {
    removeEmail.mutate(id, {
      onSettled: () => setConfirmDelete(null),
    });
  };

  if (isLoading) {
    return <LoadingSpinner padding="32" />;
  }
  if (isLoadingError) return <LoadError what="De toegangslijst" singular onRetry={refetch} />;

  const query = search.trim().toLowerCase();
  const found = (emails ?? []).filter((entry) => entry.email.toLowerCase().includes(query));

  return (
    <nldd-container gap="16">
      <PageToolbar
        search={{ value: search, onChange: setSearch, label: 'Zoek een e-mailadres' }}
        actions={[
          { text: 'Eerdere verzoeken', icon: 'clock-arrow-counter-clockwise', onSelect: () => sheet.push('toon', 'verzoeken') },
          { text: 'API-sleutels', icon: 'key', onSelect: () => sheet.push('toon', 'api-sleutels') },
        ]}
        add={{ text: 'Adres toevoegen', onClick: () => setAdding(true) }}
      />
      <nldd-text size="sm" color="secondary">
        <p>Alleen wie op deze lijst staat, kan inloggen.</p>
      </nldd-text>

      {/* The rows hold a control, they are not one: hence type="form". */}
      <InDelen rows={found} wat="adressen">
      {(shown) => (
      <nldd-list type="form" appearance="box-base" accessible-label="Toegangslijst e-mailadressen">
        {shown.map((entry) => (
          <nldd-list-item key={entry.id}>
            <nldd-text-cell
              text={entry.email}
              supporting-text={
                `Toegevoegd op ${new Date(entry.created_at).toLocaleDateString('nl-NL')}` +
                (entry.added_by ? ` door ${entry.added_by}` : '')
              }
            />
            <nldd-cell width="fit-content">
              <NlddIconButton
                icon="trash"
                accessibleLabel={`${entry.email} verwijderen`}
                variant="neutral-transparent"
                onClick={() => setConfirmDelete({ id: entry.id, email: entry.email })}
              />
            </nldd-cell>
          </nldd-list-item>
        ))}
        <div slot="empty">
          <EmptyState icon="inbox" title={search.trim() ? 'Geen adres gevonden' : 'Geen e-mailadressen op de toegangslijst'} />
        </div>
      </nldd-list>
      )}
      </InDelen>

      <Modal
        form
        dismissText="Annuleer"
        open={adding}
        onClose={closeForm}
        title="Adres toevoegen"
        placement="right"
        size="sm"
        footer={<FormModalFooter onSubmit={() => handleAdd()} submitLabel="Voeg toe" isLoading={addEmail.isPending} />}
      >
        <nldd-form>
          <form noValidate onSubmit={handleAdd}>
            <Input
              label="E-mailadres"
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              required
              error={errors.email}
            />
          </form>
        </nldd-form>
      </Modal>

      <Modal open={extra === 'verzoeken'} onClose={() => sheet.close('toon')} title="Eerdere verzoeken" placement="right" size="md" largeTitle>
        {extra === 'verzoeken' && <AccessRequestHistory />}
      </Modal>
      <Modal open={extra === 'api-sleutels'} onClose={() => sheet.close('toon')} title="API-sleutels" placement="right" size="md" largeTitle>
        {extra === 'api-sleutels' && <ApiKeyManager />}
      </Modal>

      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (confirmDelete) handleDelete(confirmDelete.id);
        }}
        title="Van de toegangslijst halen?"
        confirmLabel="Verwijder adres"
        cancelLabel="Behoud adres"
        variant="danger"
        loading={removeEmail.isPending}
      >
        {`${confirmDelete?.email ?? ''} kan daarna niet meer inloggen.`}
      </ConfirmDialog>
    </nldd-container>
  );
}
