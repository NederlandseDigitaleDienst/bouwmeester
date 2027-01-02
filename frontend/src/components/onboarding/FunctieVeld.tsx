import { useState } from 'react';

import { CreatableSelect, type SelectOption } from '@/components/common/CreatableSelect';
import { FUNCTIE_LABELS, formatFunctie } from '@/types';

const EXCLUDED_ONBOARDING_FUNCTIES = new Set([
  'minister',
  'staatssecretaris',
  'secretaris_generaal',
  'plaatsvervangend_secretaris_generaal',
]);

const DEFAULT_FUNCTIE_OPTIONS: SelectOption[] = Object.entries(FUNCTIE_LABELS)
  .filter(([value]) => !EXCLUDED_ONBOARDING_FUNCTIES.has(value))
  .map(([value, label]) => ({ value, label }));

/** Also lists a functie that is not one of the standard ones, when someone has it. */
function functieOptionsFor(functie: string): SelectOption[] {
  if (!functie || DEFAULT_FUNCTIE_OPTIONS.some((o) => o.value === functie)) return DEFAULT_FUNCTIE_OPTIONS;
  return [...DEFAULT_FUNCTIE_OPTIONS, { value: functie, label: formatFunctie(functie) || functie }];
}

interface Props {
  value: string;
  onChange: (functie: string) => void;
  error?: string;
}

/** Your own functie: pick one from the list, or type what is not in it. */
export function FunctieVeld({ value, onChange, error }: Props) {
  const [options, setOptions] = useState(() => functieOptionsFor(value));

  const create = async (text: string): Promise<string | null> => {
    const created = text.toLowerCase().replace(/\s+/g, '_');
    setOptions((prev) => [...prev, { value: created, label: text }]);
    onChange(created);
    return created;
  };

  return (
    <CreatableSelect
      label="Functie"
      value={value}
      onChange={onChange}
      options={options}
      placeholder="Zoek je functie, of typ een nieuwe..."
      onCreate={create}
      createLabel="Nieuwe functie aanmaken"
      required
      error={error}
    />
  );
}
