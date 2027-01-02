import { useState, useSyncExternalStore } from 'react';

import { NlddButton } from '@/components/nldd/NlddButton';
import { canInstall, install, onCanInstall, toestel } from '@/utils/installApp';
import { APP_GEBRUIK_UITLEG } from './appGebruik';

interface Stap {
  icon: string;
  text: string;
  uitleg?: string;
}

const OPENEN: Stap = { icon: 'mobile', text: 'Open Bouwmeester voortaan vanaf je beginscherm' };

function stappen(): Stap[] {
  switch (toestel()) {
    case 'iphone':
      return [
        { icon: 'share', text: 'Tik op Deel', uitleg: 'Zie je Deel niet? Tik dan eerst op de drie puntjes naast het adres.' },
        { icon: 'square-plus-on-square', text: 'Kies Zet op beginscherm', uitleg: 'Scrol in het menu iets naar beneden.' },
        OPENEN,
      ];
    case 'android':
      return [
        { icon: 'more', text: 'Open het menu van je browser' },
        { icon: 'plus', text: 'Kies Toevoegen aan startscherm' },
        { ...OPENEN, text: 'Open Bouwmeester voortaan vanaf je startscherm' },
      ];
    case 'computer':
      return [
        { icon: 'mobile', text: `Ga op je telefoon naar ${window.location.host}` },
        { icon: 'plus', text: 'Log in, dan staat daar hoe je hem installeert' },
      ];
  }
}

/** Suggests the app on someone's phone. They can always go on without it. */
export function AppStep({ onLater }: { onLater?: () => void }) {
  const offered = useSyncExternalStore(onCanInstall, canInstall);
  const [installed, setInstalled] = useState(false);

  if (installed) {
    return (
      <nldd-container gap="16" padding-block="32">
        <nldd-inline-dialog
          variant="success"
          text="Bouwmeester staat op je telefoon"
          supporting-text="Open hem voortaan vanaf je startscherm."
        />
        {onLater && (
          <nldd-container layout="row">
            <NlddButton text="Doorgaan" variant="primary" onClick={onLater} />
          </nldd-container>
        )}
      </nldd-container>
    );
  }

  return (
    <nldd-container gap="16">
      <nldd-container gap="4">
        <nldd-text weight="medium"><p>Zet Bouwmeester op je telefoon</p></nldd-text>
        <nldd-text size="sm" color="secondary">
          <p>Dan open je Bouwmeester met één tik en op het hele scherm. Het hoeft niet: in de browser werkt alles ook.</p>
        </nldd-text>
      </nldd-container>
      {offered && toestel() === 'android' ? (
        <nldd-container layout="row">
          <NlddButton text="Installeer" variant="primary" onClick={() => void install().then(setInstalled)} />
        </nldd-container>
      ) : (
        <nldd-list appearance="box-tinted" dividers="always" accessible-label="Zo zet je Bouwmeester op je telefoon">
          {stappen().map((stap) => (
            <nldd-list-item key={stap.text}>
              <nldd-icon-cell icon={stap.icon} size="20" />
              <nldd-spacer-cell size="8" />
              <nldd-text-cell text={stap.text} {...(stap.uitleg ? { 'supporting-text': stap.uitleg } : {})} />
            </nldd-list-item>
          ))}
        </nldd-list>
      )}
      <nldd-text size="sm" color="secondary"><p>{APP_GEBRUIK_UITLEG}</p></nldd-text>
    </nldd-container>
  );
}
