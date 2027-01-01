import { useState } from 'react';
import { useWhitelist, useAddWhitelistEmail, useRemoveWhitelistEmail } from '@/hooks/useAdmin';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { InDelen } from '@/components/common/InDelen';
import { Modal } from '@/components/common/Modal';
import { PageToolbar } from '@/components/common/PageToolbar';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { LoadError } from '@/components/common/LoadError';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { useFormCheck } from '@/hooks/useFormCheck';
import { emailFout } from '@/utils/invoer';
import { Input } from '@/components/common/Input';
import { formatDateShort } from '@/utils/dates';

/** Who may log in. */
export function WhitelistManager() {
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
        add={{ text: 'Adres toevoegen', onClick: () => setAdding(true) }}
      />
      <nldd-text size="sm" color="secondary">
        <p>Alleen wie op deze lijst staat, kan inloggen.</p>
      </nldd-text>

      {/* The rows hold a control, they are not one: hence type="form". */}
      {found.length === 0 && (
        <EmptyState icon="inbox" title={query ? 'Geen adres gevonden' : 'Nog geen adressen op de toegangslijst'} />
      )}
      <InDelen rows={found} wat="adressen">
      {(shown) => shown.length > 0 && (
      <nldd-list type="form" appearance="box-base" accessible-label="Toegangslijst e-mailadressen">
        {shown.map((entry) => (
          <nldd-list-item key={entry.id}>
            <nldd-text-cell
              text={entry.email}
              supporting-text={
                `Toegevoegd op ${formatDateShort(entry.created_at)}` +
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
