import { Fragment, useRef, type DragEvent, type ReactNode } from 'react';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { PersonAvatar } from '@/components/people/PersonAvatar';
import { usePersonDetail } from '@/contexts/PersonDetailContext';
import { useIntent } from '@/hooks/useIntent';
import { usePreparePerson } from '@/hooks/usePrepare';
import { functieVan } from '@/types';
import type { Person } from '@/types';
import { richTextToPlain } from '@/utils/richtext';
import { kort } from '@/utils/tekst';
import { werktHierTekst } from '@/utils/dienstverband';
import { useIsPhone } from '@/hooks/useMediaQuery';
import type { Werkgever } from '@/types';
import { WerkgeverTag } from './WerkgeverTag';

interface PersonRowProps {
  /** A whole person, or the little that a list of members knows. */
  person: Pick<Person, 'id' | 'naam'> & Partial<Omit<Person, 'functie'>> & { functie?: string | null };
  /** Shown before the function, such as "Leidinggevende". */
  role?: string;
  /** What this list adds, behind the function: a period, an expertise. */
  details?: (string | null | undefined)[];
  /** Who employs them, when `person` does not say it. */
  werkgevers?: Werkgever[];
  /** At the end of the row, such as a tag with the role in this list. */
  status?: ReactNode;
  /** Controls of their own, as `nldd-cell` or `nldd-list-item-segment`. */
  children?: ReactNode;
  onDragStart?: (e: DragEvent, personId: string) => void;
  /** Their card is open in the column beside the list. */
  huidig?: boolean;
}

/** One person in a list, the same everywhere: who, what they do, and a click opens their card. */
export function PersonRow({ person, role, details = [], werkgevers = person.in_dienst_bij ? [person.in_dienst_bij] : [], status, children, onDragStart, huidig }: PersonRowProps) {
  const { openPersonDetail } = usePersonDetail();
  const prepare = usePreparePerson();
  const phone = useIsPhone();
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', () => openPersonDetail(person.id));
  useIntent(ref, () => prepare(person.id));

  const what = person.is_agent
    ? ['Agent', person.description ? kort(richTextToPlain(person.description), 80) : null]
    : [role, functieVan({ functie: person.functie ?? undefined, functietitel: person.functietitel }), werktHierTekst(person.dienstverband, person.in_dienst_bij)];
  // "Afdelingshoofd · Afdelingshoofd" says nothing twice.
  // A tag does not shrink: on a phone a long name of an employer goes in the line.
  const inRegel = (w: Werkgever) => phone && w.kort.length > 10;
  const line = [...new Set([...what, ...details, ...werkgevers.filter(inRegel).map((w) => `In dienst bij ${w.kort}`)].filter(Boolean))].join(' · ');

  return (
    <nldd-list-item
      selected={orUndef(huidig)}
      {...(onDragStart ? { draggable: true, onDragStart: (e: DragEvent) => onDragStart(e, person.id) } : {})}
    >
      <nldd-list-item-segment ref={ref} button width="full">
        <nldd-cell>
          <PersonAvatar person={{ ...person, is_agent: !!person.is_agent }} />
        </nldd-cell>
        <nldd-spacer-cell size="12" />
        <nldd-text-cell text={person.naam} min-width="80px" {...(line ? { 'supporting-text': line } : {})} />
        {werkgevers.filter((w) => !inRegel(w)).map((w) => (
          <Fragment key={w.id}>
            <nldd-spacer-cell size="8" />
            <nldd-cell><WerkgeverTag werkgever={w} /></nldd-cell>
          </Fragment>
        ))}
        {status && <nldd-spacer-cell size="8" />}
        {status && <nldd-cell>{status}</nldd-cell>}
        {!children && <nldd-spacer-cell size="8" />}
        {!children && <nldd-icon-cell icon="chevron-right" size="20" color="secondary" />}
      </nldd-list-item-segment>
      {children}
      {/* A button does not let itself be dragged, so the row needs a place that is none. */}
      {onDragStart && <nldd-icon-cell icon="menu" size="20" color="secondary" title="Sleep naar een andere eenheid" />}
    </nldd-list-item>
  );
}
