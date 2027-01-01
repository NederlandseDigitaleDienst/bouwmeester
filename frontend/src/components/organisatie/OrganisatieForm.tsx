import { useState, useEffect } from 'react';
import { Modal } from '@/components/common/Modal';
import { Input } from '@/components/common/Input';
import { CreatableSelect, type SelectOption } from '@/components/common/CreatableSelect';
import { ActiveFilters } from '@/components/common/PageToolbar';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import type {
  OrganisatieEenheid,
  OrganisatieEenheidCreate,
  OrganisatieEenheidUpdate,
} from '@/types';
import { ORGANISATIE_TYPE_OPTIONS, formatFunctie, formatOrganisatieType } from '@/types';
import { useOrganisatieFlat, useOrganisatiePersonen } from '@/hooks/useOrganisatie';
import { usePermissions } from '@/hooks/usePermissions';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useFormCheck } from '@/hooks/useFormCheck';
import { todayISO } from '@/utils/dates';

interface OrganisatieFormProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: OrganisatieEenheidCreate | OrganisatieEenheidUpdate) => void;
  isLoading?: boolean;
  /** If provided, the form is in edit mode */
  editData?: OrganisatieEenheid | null;
  /** Pre-fill parent_id for adding a child */
  defaultParentId?: string | null;
}

export function OrganisatieForm({
  open,
  onClose,
  onSubmit,
  isLoading,
  editData,
  defaultParentId,
}: OrganisatieFormProps) {
  const [naam, setNaam] = useState('');
  const [type, setType] = useState('');
  const [parentId, setParentId] = useState<string>('');
  // Who lead it once this is saved.
  const [managers, setManagers] = useState<{ id: string; naam: string }[]>([]);
  // Naming a manager is a role assignment; hide it from who can't make one.
  const { hasPermission, isSuperAdmin } = usePermissions();
  const canSetManager = isSuperAdmin || hasPermission('people:assign_role');
  const [wijzigDatum, setWijzigDatum] = useState('');
  const [beschrijving, setBeschrijving] = useState('');
  // A type from a source, such as a gemeente, stays what it is.
  const typeOptions: SelectOption[] =
    editData && !ORGANISATIE_TYPE_OPTIONS.some((o) => o.value === editData.type)
      ? [...ORGANISATIE_TYPE_OPTIONS, { value: editData.type, label: formatOrganisatieType(editData.type) }]
      : ORGANISATIE_TYPE_OPTIONS;

  const { data: flatList = [] } = useOrganisatieFlat();
  const { data: personen = [] } = useOrganisatiePersonen(editData?.id ?? null);

  // Parent options from flat list, excluding self (in edit mode)
  const parentOptions: SelectOption[] = [
    { value: '', label: 'Geen, staat bovenaan' },
    ...flatList
      .filter((e) => !editData || e.id !== editData.id)
      .map((e) => ({
        value: e.id,
        label: e.naam,
        description: e.type,
      })),
  ];

  const isManager = (id: string) => managers.some((p) => p.id === id);
  const managerOptions: SelectOption[] = personen
    .filter((p) => !isManager(p.id))
    .map((p) => ({ value: p.id, label: p.naam, description: formatFunctie(p.functie) }));

  useEffect(() => {
    if (open) {
      setWijzigDatum(todayISO());
      if (editData) {
        setNaam(editData.naam);
        setType(editData.type);
        setParentId(editData.parent_id || '');
        setManagers(editData.managers ?? []);
        setBeschrijving(editData.beschrijving || '');
      } else {
        setNaam('');
        setType('');
        setParentId(defaultParentId || '');
        setManagers([]);
        setBeschrijving('');
      }
    }
  }, [open, editData, defaultParentId]);

  const waren = editData?.managers ?? [];
  const erbij = managers.filter((p) => !waren.some((w) => w.id === p.id)).map((p) => p.id);
  const eraf = waren.filter((p) => !isManager(p.id)).map((p) => p.id);
  const rolNaam = type === 'cluster' || type === 'team' ? 'Coördinator' : 'Manager';

  // What is kept with a date, so it has to be right: since when it is so.
  const metDatum =
    !!editData &&
    (naam.trim() !== editData.naam ||
      parentId !== (editData.parent_id || '') ||
      erbij.length > 0 ||
      eraf.length > 0);

  const { errors, check } = useFormCheck(
    {
      naam: !naam.trim() && 'Een naam moet ingevuld zijn.',
      type: !type && 'Er moet een type gekozen zijn.',
      wijzigDatum:
        metDatum &&
        ((!wijzigDatum && 'Een ingangsdatum moet ingevuld zijn.') ||
          (wijzigDatum > todayISO() && 'De ingangsdatum mag niet na vandaag liggen.')),
    },
    open,
  );

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!check()) return;

    // Detect empty TipTap document — treat as null
    let cleanBeschrijving: string | null = beschrijving.trim() || null;
    if (cleanBeschrijving) {
      try {
        const parsed = JSON.parse(cleanBeschrijving);
        if (
          parsed?.type === 'doc' &&
          Array.isArray(parsed.content) &&
          parsed.content.length <= 1 &&
          (!parsed.content[0]?.content || parsed.content[0].content.length === 0)
        ) {
          cleanBeschrijving = null;
        }
      } catch {
        // plain text — keep as-is
      }
    }

    onSubmit({
      naam: naam.trim(),
      type,
      parent_id: parentId || null,
      ...(erbij.length > 0 ? { add_manager_ids: erbij } : {}),
      ...(eraf.length > 0 ? { remove_manager_ids: eraf } : {}),
      beschrijving: cleanBeschrijving,
      ...(metDatum ? { wijzig_datum: wijzigDatum } : {}),
    });
  };

  const title = editData ? 'Eenheid bewerken' : 'Nieuwe eenheid';

  return (
    <Modal
      form
      dismissText="Annuleer"
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <NlddButton
            onClick={handleSubmit}
            loading={isLoading}
            text={editData ? 'Bewaar' : 'Voeg toe'}
          />
      }
    >
      {/*
        Submit/cancel live in Modal's `footer`, a sibling of `children` — not
        a descendant of nldd-form, so nldd-form-actions cannot reach them
        from here. Wrapping the body still gets autofill and label-alignment
        inheritance for the fields.
      */}
      <nldd-form>
      <form noValidate onSubmit={handleSubmit}>
      <nldd-container layout="stack" gap="16">
        <Input
          label="Naam"
          value={naam}
          onChange={(e) => setNaam(e.target.value)}
          placeholder="Bijv. Directie Openbaar Vervoer"
          autoComplete="organization"
          required
          autoFocus
          error={errors.naam}
        />

        <CreatableSelect
          label="Type"
          value={type}
          onChange={setType}
          options={typeOptions}
          placeholder="Kies een type..."
          searchable={false}
          required
          error={errors.type}
        />

        <CreatableSelect
          label="Bovenliggende eenheid"
          value={parentId}
          onChange={setParentId}
          options={parentOptions}
          placeholder="Kies een bovenliggende eenheid..."
        />

        {editData && canSetManager && (
          <nldd-container gap="8">
            <CreatableSelect
              // Empty again for the next one.
              key={managers.length}
              label={`${rolNaam} toevoegen`}
              value=""
              onChange={(id) => {
                const person = personen.find((p) => p.id === id);
                if (person) setManagers([...managers, person]);
              }}
              options={managerOptions}
              placeholder="Kies iemand uit deze eenheid..."
            />
            <ActiveFilters
              active={managers.map((p) => ({ text: p.naam, onClear: () => setManagers(managers.filter((m) => m.id !== p.id)) }))}
            />
          </nldd-container>
        )}

        {metDatum && (
          <Input
            label="Ingangsdatum"
            type="date"
            value={wijzigDatum}
            onChange={(e) => setWijzigDatum(e.target.value)}
            helperText="Vanaf deze dag geldt de nieuwe naam, plek of leiding. Rechten wijzigen meteen."
            required
            error={errors.wijzigDatum}
          />
        )}

        <RichTextFormField label="Beschrijving" value={beschrijving} onChange={setBeschrijving} />
      </nldd-container>
      </form>
      </nldd-form>
    </Modal>
  );
}
