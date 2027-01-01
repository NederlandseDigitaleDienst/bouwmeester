import { useState, useMemo, useRef } from 'react';
import { useSharing, useCreateSharing, useDeleteSharing } from '@/hooks/useSharing';
import { useOrganisatieFlat } from '@/hooks/useOrganisatie';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { usePermissions } from '@/hooks/usePermissions';
import type { SharingGrantCreate } from '@/hooks/useSharing';
import { PageToolbar } from '@/components/common/PageToolbar';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { FormModalFooter } from '@/components/common/FormModalFooter';
import { Modal } from '@/components/common/Modal';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingSpinner } from '@/components/common/LoadingSpinner';
import { Select } from '@/components/common/Select';
import { Input } from '@/components/common/Input';

type ShareMode = 'eenheid' | 'node';

const ACCESS_LABELS: Record<string, string> = {
  read: 'Lezen',
  edit: 'Bewerken',
};

const ACCESS_OPTIONS = Object.entries(ACCESS_LABELS).map(([value, label]) => ({ value, label }));

type Share = NonNullable<ReturnType<typeof useSharing>['data']>[number];

const sourceName = (share: Share) => share.source_eenheid_naam ?? 'Eén onderwerp';
const targetName = (share: Share) => share.target_eenheid_naam ?? share.target_eenheid_id;

function period(share: Share): string {
  const from = new Date(share.geldig_van).toLocaleDateString('nl-NL');
  return share.geldig_tot
    ? `${from} t/m ${new Date(share.geldig_tot).toLocaleDateString('nl-NL')}`
    : `vanaf ${from}`;
}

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
  const isPhone = useIsPhone();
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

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
  const empty = (
    <div slot="empty">
      {isError ? (
        <EmptyState icon="exclamation-triangle" title="De delingen zijn niet op te halen" />
      ) : (
        <EmptyState icon="inbox" title="Geen actieve delingen" />
      )}
    </div>
  );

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
            <Select
              label="Eenheid die deelt"
              value={form.source_eenheid_id ?? ''}
              onChange={(e) =>
                setForm((f) => ({ ...f, source_eenheid_id: e.target.value || undefined }))
              }
              placeholder="Kies een eenheid..."
              options={sourceEenheden.map((e) => ({ value: e.id, label: e.naam }))}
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
          <Select
            label="Eenheid die toegang krijgt"
            value={form.target_eenheid_id}
            onChange={(e) => setForm((f) => ({ ...f, target_eenheid_id: e.target.value }))}
            placeholder="Kies een eenheid..."
            options={sortedEenheden.map((e) => ({ value: e.id, label: e.naam }))}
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

      {isPhone ? (
        <nldd-list type="form" appearance="box-base" accessible-label="Actieve delingen">
          {shares?.map((share) => (
            <nldd-list-item key={share.id}>
              <nldd-text-cell
                overline={`${ACCESS_LABELS[share.access_level] ?? share.access_level}, ${period(share)}`}
                text={`${sourceName(share)} met ${targetName(share)}`}
                supporting-text={share.reason || undefined}
              />
              {mayEnd(share) && (
                <nldd-cell width="fit-content">
                  <NlddIconButton
                    icon="trash"
                    accessibleLabel={`Deling met ${targetName(share)} verwijderen`}
                    variant="neutral-transparent"
                    onClick={() => setRevoking(share)}
                  />
                </nldd-cell>
              )}
            </nldd-list-item>
          ))}
          {empty}
        </nldd-list>
      ) : (
        <nldd-table
          columns="minmax(160px,1fr) minmax(160px,1fr) 120px minmax(160px,1fr) 120px 120px 48px"
          md-columns="1fr 1fr 120px 48px"
          accessible-label="Actieve delingen"
        >
          <nldd-table-row slot="header">
            <nldd-text-cell text="Bron" />
            <nldd-text-cell text="Doel" />
            <nldd-text-cell text="Niveau" hide-below="md" />
            <nldd-text-cell text="Reden" hide-below="lg" />
            <nldd-text-cell text="Geldig van" hide-below="lg" />
            <nldd-text-cell text="Geldig tot" hide-below="lg" />
            <nldd-text-cell />
          </nldd-table-row>
          {shares?.map((share) => (
            <nldd-table-row key={share.id}>
              <nldd-text-cell text={sourceName(share)} />
              <nldd-text-cell text={targetName(share)} />
              <nldd-text-cell
                text={ACCESS_LABELS[share.access_level] ?? share.access_level}
                color="secondary"
                hide-below="md"
              />
              <nldd-text-cell text={share.reason || '-'} color="secondary" hide-below="lg" />
              <nldd-text-cell
                text={new Date(share.geldig_van).toLocaleDateString('nl-NL')}
                color="secondary"
                hide-below="lg"
              />
              <nldd-text-cell
                text={share.geldig_tot ? new Date(share.geldig_tot).toLocaleDateString('nl-NL') : '-'}
                color="secondary"
                hide-below="lg"
              />
              <nldd-cell width="full">
                {mayEnd(share) && (
                  <NlddIconButton
                    icon="trash"
                    accessibleLabel={`Deling met ${targetName(share)} verwijderen`}
                    variant="neutral-transparent"
                    size="sm"
                    onClick={() => setRevoking(share)}
                  />
                )}
              </nldd-cell>
            </nldd-table-row>
          ))}
          {empty}
        </nldd-table>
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
