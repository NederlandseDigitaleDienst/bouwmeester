import { Vinkje } from '@/components/common/Vinkje';

import { leadColumnTagColor } from '@/components/leads/stageColors';
import type { CasusSoort, CasusSoortSummary } from '@/types';

/** De soorten van een casus als gekleurde tags. Niets als er geen zijn. */
export function CasusSoortTags({ soorten }: { soorten?: CasusSoortSummary[] }) {
  if (!soorten || soorten.length === 0) return null;
  return (
    <>
      {soorten.map((s) => (
        // De uitleg als tooltip: wat betekent dit label ook alweer.
        <nldd-tag key={s.id} text={s.naam} color={leadColumnTagColor(s.kleur)} size="sm" {...(s.uitleg ? { title: s.uitleg } : {})} />
      ))}
    </>
  );
}

/**
 * Soorten kiezen: een vinkje per soort van het initiatief, met de uitleg
 * eronder als die er is, zodat je ziet wat je kiest. Zonder soorten in de
 * instellingen een verwijzing daarnaartoe.
 */
export function CasusSoortenKiezer({
  soorten,
  gekozen,
  onChange,
}: {
  soorten: CasusSoort[];
  gekozen: string[];
  onChange: (ids: string[]) => void;
}) {
  if (soorten.length === 0) {
    return (
      <nldd-text size="sm" color="secondary">
        <p>Nog geen casussoorten. De eigenaar voegt ze toe bij de instellingen van het initiatief.</p>
      </nldd-text>
    );
  }
  const zet = (id: string, aan: boolean) => {
    const set = new Set(gekozen);
    if (aan) set.add(id);
    else set.delete(id);
    // In de volgorde van de instellingen.
    onChange(soorten.map((s) => s.id).filter((sid) => set.has(sid)));
  };
  // Met uitleg onder elkaar, zodat de tekst leesbaar onder zijn vinkje staat;
  // zonder uitleg naast elkaar.
  const metUitleg = soorten.some((s) => s.uitleg);
  return (
    <nldd-container {...(metUitleg ? {} : { layout: 'wrap' as const })} gap={metUitleg ? '8' : '12'}>
      {soorten.map((s) => (
        <Vinkje key={s.id} label={s.naam} uitleg={s.uitleg} checked={gekozen.includes(s.id)} onChange={(aan) => zet(s.id, aan)} />
      ))}
    </nldd-container>
  );
}
