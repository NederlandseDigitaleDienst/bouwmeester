import { useState } from 'react';

import { Input } from '@/components/common/Input';
import { NlddButton } from '@/components/nldd/NlddButton';
import { OrderActions } from './OrderActions';
import { useFormCheck } from '@/hooks/useFormCheck';

interface Props {
  items: string[];
  onChange: (items: string[]) => void;
  /** Hoe één regel heet, voor de knoppen en schermlezers: "Eis", "Criterium". */
  naam: string;
  placeholder: string;
  /** Tekst bij een lege lijst. */
  leeg: string;
  /** Naam van het invoerveld onderaan, voor schermlezers: "Nieuwe eis". */
  nieuwLabel: string;
  max?: number;
}

/**
 * Een genummerde lijst korte regels om te bewerken: aanpassen, omhoog,
 * omlaag, weghalen, en onderaan een regel toevoegen (Enter of de knop).
 * Bewaar doet de aanroeper; dit onderdeel houdt alleen de lijst bij.
 * Gedeeld door de Definition of Done en de acceptatiecriteria.
 */
export function EisenLijst({ items, onChange, naam, placeholder, leeg, nieuwLabel, max = 30 }: Props) {
  const [nieuw, setNieuw] = useState('');

  const { errors, check } = useFormCheck({ nieuw: !nieuw.trim() && 'Er moet eerst iets ingevuld zijn.' });

  const voegToe = () => {
    if (items.length >= max || !check()) return;
    const t = nieuw.trim();
    onChange([...items, t]);
    setNieuw('');
  };
  const verplaats = (i: number, richting: -1 | 1) => {
    const j = i + richting;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <nldd-container gap="12">
      {items.length === 0 ? (
        <nldd-text size="sm" color="secondary"><p>{leeg}</p></nldd-text>
      ) : (
        <nldd-container gap="6">
          {items.map((item, i) => (
            <nldd-container key={i} layout="row" gap="4" vertical-alignment="center">
              <nldd-container width="20px">
                <nldd-text size="sm" color="secondary"><p>{i + 1}.</p></nldd-text>
              </nldd-container>
              <nldd-container grow width="0">
                <Input
                  type="text"
                  value={item}
                  aria-label={`${naam} ${i + 1}`}
                  maxLength={300}
                  onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
                />
              </nldd-container>
              <OrderActions
                name={`${naam} ${i + 1}`}
                first={i === 0}
                last={i === items.length - 1}
                onUp={() => verplaats(i, -1)}
                onDown={() => verplaats(i, 1)}
                onRemove={() => onChange(items.filter((_, j) => j !== i))}
              />
            </nldd-container>
          ))}
        </nldd-container>
      )}
      <nldd-container layout="row" gap="8" vertical-alignment="top">
        <nldd-container grow width="0">
          <Input
            type="text"
            value={nieuw}
            aria-label={nieuwLabel}
            maxLength={300}
            placeholder={placeholder}
            onChange={(e) => setNieuw(e.target.value)}
            error={errors.nieuw}
            onKeyDown={(e) => {
              if (e.key === 'Enter') voegToe();
            }}
          />
        </nldd-container>
        <NlddButton variant="secondary" size="sm" startIcon="plus" onClick={voegToe} disabled={items.length >= max} text="Voeg toe" />
      </nldd-container>
    </nldd-container>
  );
}
