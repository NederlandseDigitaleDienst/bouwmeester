import { useState } from 'react';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { CreatableSelect, type SelectOption } from '@/components/common/CreatableSelect';
import { DetailSection } from '@/components/common/DetailSection';
import { Input } from '@/components/common/Input';
import { ActionMenu } from '@/components/nldd/ActionMenu';
import { NlddButton } from '@/components/nldd/NlddButton';
import { PersonQuickCreateForm } from '@/components/people/PersonQuickCreateForm';
import { PersonRow } from '@/components/people/PersonRow';
import { useFormCheck } from '@/hooks/useFormCheck';
import { usePeople } from '@/hooks/usePeople';
import { useAddLid, useRemoveLid, useUpdateLid } from '@/hooks/useSamenwerkingsverbanden';
import { formatFunctie, type SamenwerkingsverbandLid, type SamenwerkingsverbandLidUpdate } from '@/types';
import { formatDate, periodeFoutmelding, todayISO } from '@/utils/dates';

/** Which form is open: a new member, or the one being changed. */
export type LidFormulier = 'nieuw' | SamenwerkingsverbandLid | null;

interface SamenwerkingsverbandLedenProps {
  swvId: string;
  leden: SamenwerkingsverbandLid[];
  canUpdate: boolean;
  /** Held by the window, so that back closes the form before the window. */
  formulier: LidFormulier;
  onFormulier: (formulier: LidFormulier) => void;
}

export function SamenwerkingsverbandLeden({ swvId, leden, canUpdate, formulier, onFormulier }: SamenwerkingsverbandLedenProps) {
  const removeLid = useRemoveLid();
  const [removing, setRemoving] = useState<SamenwerkingsverbandLid | null>(null);
  const sluit = () => onFormulier(null);

  const confirmRemove = async () => {
    if (!removing) return;
    await removeLid.mutateAsync({ swvId, lidId: removing.id }).catch(() => undefined);
    setRemoving(null);
  };

  return (
    <DetailSection
      title="Leden"
      count={leden.length}
      action={
        canUpdate && formulier !== 'nieuw' && (
          <NlddButton variant="neutral-transparent" size="sm" startIcon="plus" onClick={() => onFormulier('nieuw')} text="Toevoegen" />
        )
      }
    >
      {formulier === 'nieuw' && <NieuwLid swvId={swvId} leden={leden} onClose={sluit} />}

      {leden.length === 0 ? (
        formulier !== 'nieuw' && <nldd-text size="sm" color="secondary"><p>Nog geen leden.</p></nldd-text>
      ) : (
        <nldd-list type="list" appearance="simple" accessible-label="Leden">
          {leden.map((lid) =>
            formulier !== 'nieuw' && formulier?.id === lid.id ? (
              <LidBewerken key={lid.id} swvId={swvId} lid={lid} onClose={sluit} />
            ) : (
              <PersonRow
                key={lid.id}
                person={{ id: lid.person_id, naam: lid.person_naam }}
                details={[
                  lid.person_expertise,
                  lid.rol,
                  `sinds ${formatDate(lid.start_datum)}`,
                  lid.eind_datum ? `tot ${formatDate(lid.eind_datum)}` : null,
                ]}
              >
                {canUpdate && (
                  <nldd-cell>
                    <ActionMenu
                      accessibleLabel={`Acties voor ${lid.person_naam}`}
                      actions={[
                        { text: 'Bewerken', icon: 'pencil', onSelect: () => onFormulier(lid) },
                        { text: 'Verwijderen', icon: 'trash', destructive: true, onSelect: () => setRemoving(lid) },
                      ]}
                    />
                  </nldd-cell>
                )}
              </PersonRow>
            ),
          )}
        </nldd-list>
      )}

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={confirmRemove}
        title="Lid verwijderen"
        confirmLabel="Verwijder lid"
        cancelLabel="Behoud lid"
        variant="danger"
        loading={removeLid.isPending}
      >
        Weet je zeker dat je {removing?.person_naam} als lid wilt verwijderen?
      </ConfirmDialog>
    </DetailSection>
  );
}

function NieuwLid({ swvId, leden, onClose }: { swvId: string; leden: SamenwerkingsverbandLid[]; onClose: () => void }) {
  const addLid = useAddLid();
  const { data: people = [] } = usePeople();
  const [personId, setPersonId] = useState('');
  const [rol, setRol] = useState('');
  /** The name typed for someone who is not in the list yet. */
  const [newPerson, setNewPerson] = useState<string | null>(null);
  const { errors, check } = useFormCheck({ person: !personId && 'Er moet een persoon gekozen zijn.' });

  const alLid = new Set(leden.map((l) => l.person_id));
  const options: SelectOption[] = people
    .filter((p) => p.is_active && !p.is_agent && !alLid.has(p.id))
    .sort((a, b) => a.naam.localeCompare(b.naam))
    .map((p) => ({ value: p.id, label: p.naam, description: formatFunctie(p.functie) }));

  const submit = async () => {
    if (!check()) return;
    try {
      await addLid.mutateAsync({ swvId, data: { person_id: personId, rol: rol || null, start_datum: todayISO() } });
      onClose();
    } catch {
      // the hook said why
    }
  };

  return (
    <nldd-container gap="12">
      <nldd-container layout="grid" column-count={2} sm-column-count={1} gap="12">
        <CreatableSelect
          label="Persoon"
          value={personId}
          onChange={setPersonId}
          options={options}
          placeholder="Zoek persoon..."
          onCreate={async (naam) => {
            setNewPerson(naam);
            return null;
          }}
          createLabel="Nieuwe persoon aanmaken"
          required
          error={errors.person}
        />
        <Input label="Rol" value={rol} onChange={(e) => setRol(e.target.value)} placeholder="bv. trekker, voorzitter" />
      </nldd-container>
      <FormButtons onCancel={onClose} onSubmit={submit} loading={addLid.isPending} text="Voeg toe" />
      <PersonQuickCreateForm
        open={newPerson !== null}
        onClose={() => setNewPerson(null)}
        initialName={newPerson ?? ''}
        onCreated={setPersonId}
      />
    </nldd-container>
  );
}

function LidBewerken({ swvId, lid, onClose }: { swvId: string; lid: SamenwerkingsverbandLid; onClose: () => void }) {
  const updateLid = useUpdateLid();
  const [rol, setRol] = useState(lid.rol ?? '');
  const [start, setStart] = useState(lid.start_datum ?? '');
  const [eind, setEind] = useState(lid.eind_datum ?? '');
  const periodeFout = periodeFoutmelding(start, eind);

  const submit = async () => {
    if (periodeFout) return;
    const data: SamenwerkingsverbandLidUpdate = { rol: rol.trim() || null, eind_datum: eind || null };
    // A member always has a start date, so an emptied field leaves it as it was.
    if (start) data.start_datum = start;
    try {
      await updateLid.mutateAsync({ swvId, lidId: lid.id, data });
      onClose();
    } catch {
      // the hook said why
    }
  };

  return (
    <nldd-list-item>
      <nldd-cell width="full">
        <nldd-container gap="12" width="full">
          <nldd-text size="sm" weight="medium"><p>{lid.person_naam}</p></nldd-text>
          <nldd-container layout="grid" column-count={3} sm-column-count={1} gap="12">
            <Input label="Rol" value={rol} onChange={(e) => setRol(e.target.value)} placeholder="bv. trekker, voorzitter" />
            <Input label="Startdatum" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
            <Input label="Einddatum" type="date" value={eind} error={periodeFout} onChange={(e) => setEind(e.target.value)} />
          </nldd-container>
          <FormButtons onCancel={onClose} onSubmit={submit} loading={updateLid.isPending} text="Bewaar" />
        </nldd-container>
      </nldd-cell>
    </nldd-list-item>
  );
}

function FormButtons({ onCancel, onSubmit, loading, text }: { onCancel: () => void; onSubmit: () => void; loading: boolean; text: string }) {
  return (
    <nldd-container layout="row" gap="8" horizontal-alignment="right">
      <NlddButton variant="neutral-transparent" size="sm" onClick={onCancel} text="Annuleer" />
      <NlddButton size="sm" onClick={onSubmit} loading={loading} text={text} />
    </nldd-container>
  );
}
