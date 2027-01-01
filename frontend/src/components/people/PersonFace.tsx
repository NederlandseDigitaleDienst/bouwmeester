import { useRef } from 'react';
import { useNlddEvent } from '@/components/nldd/events';
import { PersonAvatar } from '@/components/people/PersonAvatar';
import { usePersonDetail } from '@/contexts/PersonDetailContext';
import { useIntent } from '@/hooks/useIntent';
import { usePreparePerson } from '@/hooks/usePrepare';
import { WerkgeverTag } from '@/components/people/WerkgeverTag';
import type { Mens } from '@/utils/mensen';

/** A face that opens the card of that person. `compact` leaves only where and how they work under the function, and who employs them. */
export function PersonFace({ mens, compact, huidig }: { mens: Mens; compact: boolean; huidig: boolean }) {
  const ref = useRef<HTMLElement>(null);
  const { openPersonDetail } = usePersonDetail();
  const prepare = usePreparePerson();
  const { person, functie, regels, werktHier, werkgevers } = mens;
  useNlddEvent(ref, 'click', () => openPersonDetail(person.id));
  useIntent(ref, () => prepare(person.id));

  return (
    <nldd-card ref={ref} button accessible-label={person.naam} background={huidig ? 'accent-tinted' : undefined}>
      <nldd-container gap="8" padding="16" horizontal-alignment="center">
        <PersonAvatar person={{ ...person, is_agent: !!person.is_agent }} size="80" />
        <nldd-text size="sm" weight="bold" horizontal-alignment="center"><p>{person.naam}</p></nldd-text>
        {functie && <nldd-text size="xs" horizontal-alignment="center"><p>{functie}</p></nldd-text>}
        {/* On a phone the rest is one tap away; on the card it made a column of one word per line. */}
        {(compact ? regels.filter((regel, i) => i === 0 || regel === werktHier) : regels).map((regel) => (
          <nldd-text key={regel} size="xs" color="secondary" horizontal-alignment="center"><p>{regel}</p></nldd-text>
        ))}
        {werkgevers.map((w) => <WerkgeverTag key={w.id} werkgever={w} />)}
      </nldd-container>
    </nldd-card>
  );
}
