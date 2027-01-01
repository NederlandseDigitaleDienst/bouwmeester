import type { Werkgever } from '@/types';
import { kort } from '@/utils/tekst';
import { verdeling, werkgeverKleur } from '@/utils/werkgever';

/** Who employs someone, in the color that employer has everywhere. */
export function WerkgeverTag({ werkgever, aantal }: {
  werkgever: Werkgever;
  /** How many people, in a summary. */
  aantal?: number;
}) {
  const wat = `In dienst bij ${werkgever.naam}`;
  return (
    <nldd-tag
      size="sm"
      color={werkgeverKleur(werkgever)}
      icon="circle-filled-extra-small"
      text={`${kort(werkgever.kort, 28)}${aantal ? ` ${aantal}` : ''}`}
      accessible-label={aantal ? `${wat}: ${aantal}` : wat}
      title={wat}
    />
  );
}

const MEEST = 6;

/**
 * Who employs a group of people, which also explains the colors in the list
 * below it. Left out when it is the same for everyone.
 */
export function WerkgeverVerdeling({ mensen }: { mensen: { id: string; werkgevers: Werkgever[] }[] }) {
  const rijen = verdeling(mensen);
  if (rijen.length < 2) return null;
  const rest = Math.max(0, rijen.length - MEEST);
  // Said too, or the numbers would not add up.
  const onbekend = new Set(mensen.filter((m) => m.werkgevers.length === 0).map((m) => m.id)).size;
  return (
    <nldd-container layout="wrap" gap="8" vertical-alignment="center">
      <nldd-text size="sm" color="secondary"><p>In dienst bij</p></nldd-text>
      {rijen.slice(0, MEEST).map(({ werkgever, aantal }) => <WerkgeverTag key={werkgever.id} werkgever={werkgever} aantal={aantal} />)}
      {rest + onbekend > 0 && ( 
        <nldd-text size="sm" color="secondary">
          <p>{[rest > 0 && `en ${rest} andere ${rest === 1 ? 'organisatie' : 'organisaties'}`, onbekend > 0 && `${onbekend} nog niet ingevuld`].filter(Boolean).join(', ')}</p>
        </nldd-text>
      )}
    </nldd-container>
  );
}
