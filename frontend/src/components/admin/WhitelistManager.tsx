import { useState } from 'react';
import { useWhitelist, useAddWhitelistEmail, useRemoveWhitelistEmail } from '@/hooks/useAdmin';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { LoadError } from '@/components/common/LoadError';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { useFormCheck } from '@/hooks/useFormCheck';
import { emailFout } from '@/utils/invoer';
import { Input } from '@/components/common/Input';

export function WhitelistManager() {
  const { data: emails, isLoading, isLoadingError, refetch } = useWhitelist();
  const addEmail = useAddWhitelistEmail();
  const removeEmail = useRemoveWhitelistEmail();
  const [newEmail, setNewEmail] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; email: string } | null>(null);

  const { errors, check } = useFormCheck({
    email:
      (!newEmail.trim() && 'Een e-mailadres moet ingevuld zijn.') ||
      emailFout(newEmail),
  });

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!check()) return;
    const trimmed = newEmail.trim();
    addEmail.mutate(trimmed, {
      onSuccess: () => setNewEmail(''),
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

  return (
    <nldd-container gap="16">
      {/* Add form */}
      <nldd-form>
      <form noValidate onSubmit={handleAdd}>
        <nldd-container layout="row" gap="8">
          <nldd-container grow width="0">
            <Input
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="E-mailadres toevoegen..."
              aria-label="E-mailadres toevoegen"
              autoComplete="email"
              required
              error={errors.email}
            />
          </nldd-container>
          <NlddButton
            type="submit"
            text="Voeg toe"
            startIcon="plus"
            loading={addEmail.isPending}
          />
        </nldd-container>
      </form>
      </nldd-form>

      {/* The rows hold a control, they are not one: hence type="form". */}
      <nldd-list type="form" appearance="box-base" accessible-label="Toegangslijst e-mailadressen">
        {emails?.map((entry) => (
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
          <EmptyState icon="inbox" title="Geen e-mailadressen op de toegangslijst" />
        </div>
      </nldd-list>

      <nldd-text size="xs" color="secondary">
        <p>
          Alleen personen met een e-mailadres op deze lijst kunnen inloggen. Wanneer de lijst leeg is,
          is alle toegang open (lokale ontwikkeling).
        </p>
      </nldd-text>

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
