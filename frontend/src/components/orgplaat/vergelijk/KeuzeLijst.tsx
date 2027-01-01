import { useRef } from 'react';
import { NlddButton } from '@/components/nldd/NlddButton';
import { orUndef, useNlddEvent } from '@/components/nldd/events';

export interface Keuze {
  key: string;
  titel: string;
  uitleg: string;
}

function KeuzeRij({ keuze, aan, onZet }: { keuze: Keuze; aan: boolean; onZet: (aan: boolean) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'change', (e) => {
    const naar = (e as CustomEvent<{ checked?: boolean }>).detail?.checked;
    onZet(naar ?? !aan);
  });
  return (
    <nldd-list-item ref={ref} checkbox checked={orUndef(aan)}>
      <nldd-cell width="fit-content">
        <nldd-checkbox decorative checked={orUndef(aan)} />
      </nldd-cell>
      <nldd-spacer-cell size="12" />
      <nldd-text-cell text={keuze.titel} supporting-text={keuze.uitleg} />
    </nldd-list-item>
  );
}

interface KeuzeLijstProps {
  titel: string;
  uitleg: string;
  keuzes: Keuze[];
  gekozen: Set<string>;
  onZet: (keys: string[], aan: boolean) => void;
  /** Only to read: nothing can be taken over from this plate. */
  alleenLezen: boolean;
}

/** Differences of one kind, each to be ticked. Nothing is ticked beforehand. */
export function KeuzeLijst({ titel, uitleg, keuzes, gekozen, onZet, alleenLezen }: KeuzeLijstProps) {
  if (!keuzes.length) return null;
  const allesAan = keuzes.every((k) => gekozen.has(k.key));
  return (
    <nldd-container gap="12">
      <nldd-container layout="wrap" gap="8" vertical-alignment="center">
        <nldd-container grow width="240px" gap="4">
          <nldd-title size="display-5"><h2>{`${titel} (${keuzes.length})`}</h2></nldd-title>
          <nldd-text size="sm" color="secondary"><p>{uitleg}</p></nldd-text>
        </nldd-container>
        {!alleenLezen && keuzes.length > 1 && (
          <NlddButton
            text={allesAan ? 'Selecteer niets' : 'Selecteer alles'}
            accessibleLabel={`${allesAan ? 'Selecteer niets' : 'Selecteer alles'}: ${titel}`}
            variant="secondary"
            size="sm"
            onClick={() => onZet(keuzes.map((k) => k.key), !allesAan)}
          />
        )}
      </nldd-container>
      <nldd-list appearance="box-tinted" accessible-label={titel}>
        {keuzes.map((k) =>
          alleenLezen ? (
            <nldd-list-item key={k.key}>
              <nldd-text-cell text={k.titel} supporting-text={k.uitleg} />
            </nldd-list-item>
          ) : (
            <KeuzeRij key={k.key} keuze={k} aan={gekozen.has(k.key)} onZet={(aan) => onZet([k.key], aan)} />
          ),
        )}
      </nldd-list>
    </nldd-container>
  );
}
