import { useState } from 'react';
import { createOrganisatieEenheid } from '@/api/organisatie';
import { CreatableSelect, type SelectOption } from '@/components/common/CreatableSelect';
import { Input } from '@/components/common/Input';
import { Select } from '@/components/common/Select';
import { useSearchWerkgevers } from '@/hooks/useOrganisatie';
import { usePermissions } from '@/hooks/usePermissions';
import { DIENSTVERBAND_LABELS, formatOrganisatieType } from '@/types';
import { todayISO } from '@/utils/dates';
import type { DienstverbandWaarden, PlaatsingWaarden, Werkgever } from './plaatsing';

const DIENSTVERBAND_OPTIONS = Object.entries(DIENSTVERBAND_LABELS).map(([value, label]) => ({ value, label }));

interface WerkgeverSelectProps {
  value: Werkgever | null;
  onChange: (werkgever: Werkgever | null) => void;
  /** A new one is made as a market party, the only kind no source knows. */
  magAanmaken?: boolean;
}

/** Who employs someone: any organisation that can employ people, found by name or afkorting. */
export function WerkgeverSelect({ value, onChange, magAanmaken }: WerkgeverSelectProps) {
  const [query, setQuery] = useState('');
  const { data: gevonden = [] } = useSearchWerkgevers(query);
  const naamVan = (e: { naam: string; afkorting?: string | null }) =>
    e.afkorting && e.afkorting !== e.naam ? `${e.afkorting} (${e.naam})` : e.naam;
  const options: SelectOption[] = gevonden.map((e) => ({
    value: e.id,
    label: naamVan(e),
    description: formatOrganisatieType(e.type),
  }));
  if (value && !options.some((o) => o.value === value.id)) options.unshift({ value: value.id, label: value.naam });

  return (
    <CreatableSelect
      label="In dienst bij"
      value={value?.id ?? ''}
      onChange={(id) => {
        const label = options.find((o) => o.value === id)?.label;
        if (label) onChange({ id, naam: label });
      }}
      onClear={() => onChange(null)}
      options={options}
      placeholder="Zoek een organisatie, bijvoorbeeld ODI"
      filterLocally={false}
      onQueryChange={setQuery}
      emptyMessage={query.trim().length < 2 ? 'Typ minimaal 2 tekens om te zoeken' : 'Geen organisatie gevonden'}
      onCreate={
        magAanmaken
          ? async (naam) => {
              const nieuw = await createOrganisatieEenheid({ naam, type: 'marktpartij', parent_id: null });
              onChange({ id: nieuw.id, naam: nieuw.naam });
              return null;
            }
          : undefined
      }
      createLabel={magAanmaken ? 'Nieuwe marktpartij toevoegen' : undefined}
    />
  );
}

interface DienstverbandVeldenProps {
  value: DienstverbandWaarden;
  onChange: (value: DienstverbandWaarden) => void;
}

/** How someone works in an eenheid and, when not in dienst there, who employs them. */
export function DienstverbandVelden({ value, onChange }: DienstverbandVeldenProps) {
  const { hasPermission } = usePermissions();
  return (
    <>
      <nldd-form-field label="Dienstverband">
        <Select
          aria-label="Dienstverband"
          value={value.dienstverband}
          onChange={(e) => onChange({ ...value, dienstverband: e.target.value })}
          options={DIENSTVERBAND_OPTIONS}
        />
      </nldd-form-field>
      {value.dienstverband !== 'in_dienst' && (
        <WerkgeverSelect
          value={value.werkgever}
          onChange={(werkgever) => onChange({ ...value, werkgever })}
          magAanmaken={value.dienstverband === 'ingehuurd' && hasPermission('org:create')}
        />
      )}
    </>
  );
}

interface PlaatsingVeldenProps {
  value: PlaatsingWaarden;
  onChange: (value: PlaatsingWaarden) => void;
  errors: { start?: string; eind?: string };
}

/** Everything about a placement besides who and where. */
export function PlaatsingVelden({ value, onChange, errors }: PlaatsingVeldenProps) {
  return (
    <>
      <DienstverbandVelden value={value} onChange={(deel) => onChange({ ...value, ...deel })} />
      <Input
        label="Functie in dit team"
        value={value.functie}
        maxLength={200}
        onChange={(e) => onChange({ ...value, functie: e.target.value })}
        helperText="Staat zo ook op de orgplaat."
      />
      <Input
        label="Eerste dag"
        type="date"
        required
        value={value.start}
        onChange={(e) => onChange({ ...value, start: e.target.value })}
        helperText={value.start > todayISO() ? 'Telt mee vanaf deze dag.' : undefined}
        error={errors.start}
      />
      <Input
        label="Laatste dag"
        type="date"
        value={value.eind}
        onChange={(e) => onChange({ ...value, eind: e.target.value })}
        error={errors.eind}
      />
    </>
  );
}
