import { useState, useMemo, useRef } from 'react';
import { useSharing, useCreateSharing, useDeleteSharing } from '@/hooks/useSharing';
import { useFormCheck } from '@/hooks/useFormCheck';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { usePermissions } from '@/hooks/usePermissions';
import type { SharingGrantCreate } from '@/hooks/useSharing';
import { PageToolbar } from '@/components/common/PageToolbar';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { Modal } from '@/components/common/Modal';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { CreatableSelect } from '@/components/common/CreatableSelect';
import { Select } from '@/components/common/Select';
import { Input } from '@/components/common/Input';
import { periodeTekst } from '@/utils/dates';
import { eenheidOptie } from '@/utils/eenheid';

type ShareMode = 'eenheid' | 'node';

const ACCESS_LABELS: Record<string, string> = {
  read: 'Lezen',
  edit: 'Bewerken',
};

const ACCESS_OPTIONS = Object.entries(ACCESS_LABELS).map(([value, label]) => ({ value, label }));

type Share = NonNullable<ReturnType<typeof useSharing>['data']>[number];

const sourceName = (share: Share) => share.source_eenheid_naam ?? 'Eén onderwerp';
const targetName = (share: Share) => share.target_eenheid_naam ?? share.target_eenheid_id;

const INITIAL_FORM: SharingGrantCreate & { mode: ShareMode } = {
  mode: 'eenheid',
  source_eenheid_id: undefined,
  source_node_id: undefined,
  target_eenheid_id: '',
  access_level: 'read',
  reason: '',
  geldig_van: '',
  geldig_tot: '',
};

export function SharingManager() {
  const { data: shares, isLoading, isError } = useSharing();
  const { data: eenheden } = useOrganisatieFlat();
  const { managesEenheid } = usePermissions();
  const createSharing = useCreateSharing();
  const deleteSharing = useDeleteSharing();

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(INITIAL_FORM);
  const [revoking, setRevoking] = useState<Share | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const modeGroupRef = useRef<HTMLElement>(null);
  const reasonRef = useRef<HTMLElement>(null);
  const geldigVanRef = useRef<HTMLElement>(null);
  const geldigTotRef = useRef<HTMLElement>(null);

  useNlddEvent(modeGroupRef, 'change', (e) => {
    const mode = eventValue(e) as ShareMode;
    if (mode === 'eenheid') setForm((f) => ({ ...f, mode, source_node_id: undefined }));
    else if (mode === 'node') setForm((f) => ({ ...f, mode, source_eenheid_id: undefined }));
  });
  useNlddEvent(reasonRef, 'input', (e) => setForm((f) => ({ ...f, reason: eventValue(e) })));
  useNlddEvent(geldigVanRef, 'input', (e) => setForm((f) => ({ ...f, geldig_van: eventValue(e) })));
  useNlddEvent(geldigTotRef, 'input', (e) => setForm((f) => ({ ...f, geldig_tot: eventValue(e) })));

  const sortedEenheden = useMemo(
    () => [...(eenheden ?? [])].sort((a, b) => a.naam.localeCompare(b.naam)),
    [eenheden],
  );
  // Sharing needs org:manage on the source: only eenheden this person manages.
  const sourceEenheden = useMemo(
    () => sortedEenheden.filter((e) => managesEenheid(e.id)),
    [sortedEenheden, managesEenheid],
  );

  // The server asks the same of who ends a deling. For a single item only the server knows the eenheid.
  const mayEnd = (share: Share) => !share.source_eenheid_id || managesEenheid(share.source_eenheid_id);

  const { errors, check } = useFormCheck({
    bron: form.mode === 'eenheid' && !form.source_eenheid_id && 'Er moet een eenheid gekozen zijn die deelt.',
    doel: !form.target_eenheid_id && 'Er moet een eenheid gekozen zijn die toegang krijgt.',
  }, showForm);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!check()) return;

    const payload: SharingGrantCreate = {
      target_eenheid_id: form.target_eenheid_id,
      access_level: form.access_level,
    };

    if (form.mode === 'eenheid') {
      payload.source_eenheid_id = form.source_eenheid_id;
    } else {
      payload.source_node_id = form.source_node_id;
    }

    if (form.reason?.trim()) payload.reason = form.reason.trim();
    if (form.geldig_van) payload.geldig_van = form.geldig_van;
    if (form.geldig_tot) payload.geldig_tot = form.geldig_tot;

    createSharing.mutate(payload, {
      onSuccess: () => {
        setForm(INITIAL_FORM);
        setShowForm(false);
      },
    });
  };

  const closeForm = () => {
    setForm(INITIAL_FORM);
    setShowForm(false);
  };

  if (isLoading) {
    return <LoadingSpinner padding="32" />;
  }

  // A list that failed to load is not an empty one: that would hide who has access.
  const empty = isError
    ? <EmptyState icon="exclamation-triangle" title="De delingen zijn niet op te halen" />
    : <EmptyState icon="inbox" title="Nog geen delingen" />;

  return (
    <nldd-container gap="16">
      <PageToolbar
        note={<nldd-text size="sm" color="secondary"><p>Zo ziet of bewerkt een eenheid iets van een andere eenheid.</p></nldd-text>}
        add={{ text: 'Nieuwe deling', onClick: () => setShowForm(true) }}
      />

      <Modal
        form
        dismissText="Annuleer"
        open={showForm}
        onClose={closeForm}
        title="Nieuwe deling"
        placement="right"
        size="md"
        footer={
          <FormModalFooter
            onSubmit={() => formRef.current?.requestSubmit()}
            submitLabel="Voeg toe"
            isLoading={createSharing.isPending}
          />
        }
      >
        <nldd-form>
        <form ref={formRef} onSubmit={handleSubmit}>
          <nldd-container gap="16">
          {/* Mode toggle */}
          <nldd-radio-button-group ref={modeGroupRef} accessible-label="Wat deel je?" name="share-mode">
            <nldd-radio-button-field
              label="Hele eenheid delen"
              value="eenheid"
              checked={form.mode === 'eenheid' ? true : undefined}
            />
            <nldd-radio-button-field
              label="Eén onderwerp delen"
              value="node"
              checked={form.mode === 'node' ? true : undefined}
            />
          </nldd-radio-button-group>

          {/* Source */}
          {form.mode === 'eenheid' ? (
            <CreatableSelect
              label="Eenheid die deelt"
              value={form.source_eenheid_id ?? ''}
              error={errors.bron}
              onChange={(id) => setForm((f) => ({ ...f, source_eenheid_id: id || undefined }))}
              placeholder="Kies een eenheid..."
              options={sourceEenheden.map(eenheidOptie)}
              required
            />
          ) : (
            <Input
              label="Id van het onderwerp"
              value={form.source_node_id ?? ''}
              onChange={(e) => setForm((f) => ({ ...f, source_node_id: e.target.value || undefined }))}
              placeholder="Het stuk achter /nodes/ in de link"
              required
            />
          )}

          {/* Target */}
          <CreatableSelect
            label="Eenheid die toegang krijgt"
            value={form.target_eenheid_id}
            error={errors.doel}
            onChange={(id) => setForm((f) => ({ ...f, target_eenheid_id: id }))}
            placeholder="Kies een eenheid..."
            options={sortedEenheden.map(eenheidOptie)}
            required
          />

          {/* Access level. Always has a value, so marked required rather than
              letting Select label it optional. */}
          <Select
            label="Wat mag die eenheid?"
            value={form.access_level}
            onChange={(e) =>
              setForm((f) => ({ ...f, access_level: e.target.value as 'read' | 'edit' }))
            }
            options={ACCESS_OPTIONS}
            required
          />

          {/* Reason */}
          <nldd-form-field label="Reden" optional>
            <nldd-text-field
              ref={reasonRef}
              value={form.reason ?? ''}
              placeholder="Bijv. samenwerking project X"
            />
          </nldd-form-field>

          {/* Date range */}
          <nldd-container layout="grid" column-count={2} gap="12">
            <nldd-form-field label="Geldig van" optional>
              <nldd-date-field ref={geldigVanRef} value={form.geldig_van ?? ''} />
            </nldd-form-field>
            <nldd-form-field label="Geldig tot" optional>
              <nldd-date-field ref={geldigTotRef} value={form.geldig_tot ?? ''} />
            </nldd-form-field>
          </nldd-container>
          </nldd-container>
        </form>
        </nldd-form>
      </Modal>

      {!shares?.length ? empty : (
        <Lijst rijen={shares} label="Actieve delingen" wat="delingen">
          {(share) => (
            <LijstRij
              key={share.id}
              titel={`${sourceName(share)} met ${targetName(share)}`}
              feiten={[periodeTekst(share.geldig_van, share.geldig_tot), share.reason]}
              status={{ tekst: ACCESS_LABELS[share.access_level] ?? share.access_level, kleur: 'coolgray' }}
              acties={mayEnd(share) ? [{ text: 'Verwijderen', icon: 'trash', destructive: true, onSelect: () => setRevoking(share) }] : []}
            />
          )}
        </Lijst>
      )}

      <ConfirmDialog
        open={!!revoking}
        onClose={() => setRevoking(null)}
        onConfirm={() => {
          if (revoking) deleteSharing.mutate(revoking.id, { onSettled: () => setRevoking(null) });
        }}
        title="Deling verwijderen?"
        confirmLabel="Verwijder deling"
        cancelLabel="Behoud deling"
        variant="danger"
        loading={deleteSharing.isPending}
      >
        {revoking ? `${targetName(revoking)} verliest de toegang tot ${sourceName(revoking)}.` : ''}
      </ConfirmDialog>
    </nldd-container>
  );
}
