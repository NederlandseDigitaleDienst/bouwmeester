import { useState } from 'react';
import { createOrganisatieEenheid } from '@/api/organisatie';
import { CreatableSelect, type SelectOption } from '@/components/common/CreatableSelect';
import { Input } from '@/components/common/Input';
import { Select } from '@/components/common/Select';
import { useOrganisatieEenheid, useSearchWerkgevers } from '@/hooks/useOrganisatie';
import { usePermissions } from '@/hooks/usePermissions';
import { formatOrganisatieType } from '@/types';
import { todayISO } from '@/utils/dates';
import { WERKT_HIER_OPTIONS, type DienstverbandWaarden, type GekozenWerkgever, type PlaatsingWaarden } from './plaatsing';

interface WerkgeverSelectProps {
  value: GekozenWerkgever | null;
  onChange: (werkgever: GekozenWerkgever | null) => void;
  /** A new one is made as a market party, the only kind no source knows. */
  magAanmaken?: boolean;
}

/** Which other organisation employs someone: any organisation that can employ people, found by name or afkorting. */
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
      label="Welke organisatie"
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
  /** Where they work: that says who employs them, unless it is someone else. */
  eenheidId: string;
  value: DienstverbandWaarden;
  onChange: (value: DienstverbandWaarden) => void;
  /** The question is about the one who fills it in. */
  zelf?: boolean;
  error?: string;
}

/**
 * Who employs someone. Mostly the organisation the eenheid is part of, and then
 * that is the whole answer. Otherwise who else, and how they work here.
 */
export function DienstverbandVelden({ eenheidId, value, onChange, zelf, error }: DienstverbandVeldenProps) {
  const { hasPermission } = usePermissions();
  const { data: eenheid } = useOrganisatieEenheid(eenheidId);
  const werkgever = eenheid?.werkgever;
  const elders = !!value.dienstverband && value.dienstverband !== 'in_dienst';
  return (
    <>
      <nldd-form-field
        label="In dienst bij"
        supporting-label={zelf ? 'De organisatie die je salaris betaalt. Dat kan een andere zijn dan waar je werkt.' : 'De organisatie die het salaris betaalt.'}
      >
        <Select
          aria-label="In dienst bij"
          error={error}
          value={!value.dienstverband ? '' : elders ? 'anders' : 'hier'}
          onChange={(e) =>
            onChange(
              e.target.value === 'anders'
                ? { ...value, dienstverband: elders ? value.dienstverband : 'op_opdracht' }
                : { ...value, dienstverband: e.target.value === 'hier' ? 'in_dienst' : '' },
            )
          }
          options={[
            ...(value.dienstverband ? [] : [{ value: '', label: 'Kies een organisatie' }]),
            { value: 'hier', label: werkgever?.naam ?? 'De organisatie waar deze eenheid bij hoort' },
            { value: 'anders', label: 'Een andere organisatie' },
          ]}
        />
      </nldd-form-field>
      {elders && (
        <>
          <WerkgeverSelect
            value={value.werkgever}
            onChange={(gekozen) => onChange({ ...value, werkgever: gekozen })}
            magAanmaken={value.dienstverband === 'ingehuurd' && hasPermission('org:create')}
          />
          <nldd-form-field label={zelf ? 'Je werkt hier' : 'Werkt hier'}>
            <Select
              aria-label={zelf ? 'Je werkt hier' : 'Werkt hier'}
              value={value.dienstverband}
              onChange={(e) => onChange({ ...value, dienstverband: e.target.value })}
              options={WERKT_HIER_OPTIONS}
            />
          </nldd-form-field>
        </>
      )}
    </>
  );
}

interface PlaatsingVeldenProps {
  /** Where; without one it is not asked yet who employs them. */
  eenheidId: string;
  /** An agent is employed by nobody. */
  agent?: boolean;
  value: PlaatsingWaarden;
  onChange: (value: PlaatsingWaarden) => void;
  errors: { start?: string; eind?: string };
}

/** Everything about a placement besides who and where. */
export function PlaatsingVelden({ eenheidId, agent, value, onChange, errors }: PlaatsingVeldenProps) {
  return (
    <>
      {eenheidId && !agent && <DienstverbandVelden eenheidId={eenheidId} value={value} onChange={(deel) => onChange({ ...value, ...deel })} />}
      <Input
        label="Functie in deze eenheid"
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
