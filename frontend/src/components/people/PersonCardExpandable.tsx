import { useRef, useState, type JSX } from 'react';
import { Card } from '@/components/common/Card';
import { Badge } from '@/components/common/Badge';
import { SendMessageModal } from '@/components/common/SendMessageModal';
import { PersonAvatar } from '@/components/people/PersonAvatar';
import { PersonDetails } from '@/components/people/PersonDetails';
import { Icon } from '@/components/nldd/Icon';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useNlddEvent } from '@/components/nldd/events';
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard';
import { functieVan } from '@/types';
import { richTextToPlain } from '@/utils/richtext';
import { kort } from '@/utils/tekst';
import type { Person } from '@/types';

interface PersonCardExpandableProps {
  person: Person;
  onEditPerson?: (person: Person) => void;
  onDragStartPerson?: (e: React.DragEvent, person: Person) => void;
  isManager?: boolean;
  /** Override the manager badge label (e.g. "Coördinator" for teams) */
  managerLabel?: string;
  /** Extra badge shown on the right side (e.g. stakeholder role) */
  extraBadge?: React.ReactNode;
  /** Show end/delete buttons on placements (only on person/org pages) */
  showPlacementActions?: boolean;
}

/**
 * An external link (TK OData, Wikidata) inside a card that is itself
 * clickable. `nldd-link`'s click bubbles same as a native anchor would, so it
 * is stopped here before it reaches the card's own expand handler — same
 * pattern as `ContactLink` in PersonCard.tsx.
 */
function ExternalRefLink({ href, text }: { href: string; text: string }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', (e) => e.stopPropagation());
  return (
    <nldd-link ref={ref} href={href} text={text} target="_blank" size="xs" />
  );
}

/**
 * A container whose clicks stay out of the card around it. A listener on the
 * element: a React `onClickCapture` runs on the root, before the click gets to
 * the button inside, which then never hears it.
 */
function OwnClicks(props: JSX.IntrinsicElements['nldd-container']) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', (e) => e.stopPropagation());
  return <nldd-container ref={ref} {...props} />;
}

export function PersonCardExpandable({ person, onEditPerson, onDragStartPerson, isManager, managerLabel, extraBadge, showPlacementActions }: PersonCardExpandableProps) {
  const [expanded, setExpanded] = useState(false);
  const { copied, copy } = useCopyToClipboard(1500);
  const [messageOpen, setMessageOpen] = useState(false);

  const displayEmail = person.default_email || person.email;
  const handleCopyEmail = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (displayEmail) {
      copy(displayEmail);
    }
  };

  return (
    <Card
      hoverable
      onClick={() => setExpanded(!expanded)}
      draggable={!!onDragStartPerson}
      onDragStart={onDragStartPerson ? (e: React.DragEvent) => onDragStartPerson(e, person) : undefined}
    >
      <nldd-container layout="row" gap="12">
        <PersonAvatar person={person} size="32" />
        <nldd-container grow width="0">
          <nldd-container layout="wrap" gap="8" vertical-alignment="center">
            <nldd-text size="sm" weight="medium"><p>{person.naam}</p></nldd-text>
            {person.is_agent && <Badge color="paars">Agent</Badge>}
            {isManager && (() => {
              const label = managerLabel ?? 'Manager';
              return (
                <Badge color={label === 'Bewindspersoon' ? 'paars' : 'lintblauw'}>
                  {label}
                </Badge>
              );
            })()}
            {extraBadge && (
              <>
                <nldd-spacer direction="horizontal" size="flexible" />
                <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">{extraBadge}</nldd-container>
              </>
            )}
          </nldd-container>
          <nldd-container layout="wrap" gap="12" vertical-alignment="center">
            {displayEmail && (
              <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center" title="Klik om e-mail te kopiëren">
                <CopyEmailButton text={copied ? 'Gekopieerd!' : displayEmail} onClick={handleCopyEmail} />
              </nldd-container>
            )}
            {person.default_phone && (
              <nldd-link
                href={`tel:${person.default_phone}`}
                size="xs"
                start-icon="at"
                text={person.default_phone}
                onClick={(e: React.MouseEvent) => e.stopPropagation()}
              />
            )}
            {functieVan(person) && !person.is_agent && (
              <nldd-container layout="row" width="fit-content" gap="4" vertical-alignment="center">
                <Icon name="business-suitcase" size="xs" />
                <nldd-text size="xs" color="secondary">
                  <p>{functieVan(person)}</p>
                </nldd-text>
              </nldd-container>
            )}
            {person.description && person.is_agent && (
              <nldd-text size="xs" color="secondary">
                <p>{expanded ? richTextToPlain(person.description) : kort(richTextToPlain(person.description), 120)}</p>
              </nldd-text>
            )}
            {/* Externe links: TK OData, Wikidata */}
            {expanded && (person.tk_persoon_id || person.wikidata_qid) && (
              <nldd-container layout="row" width="fit-content" gap="12" vertical-alignment="center">
                {person.tk_persoon_id && (
                  <ExternalRefLink
                    href={`https://www.tweedekamer.nl/kamerleden_en_commissies/alle_kamerleden/${person.tk_persoon_id}`}
                    text="Tweede Kamer ↗"
                  />
                )}
                {person.wikidata_qid && (
                  <ExternalRefLink
                    href={`https://www.wikidata.org/wiki/${person.wikidata_qid}`}
                    text={`Wikidata ${person.wikidata_qid} ↗`}
                  />
                )}
              </nldd-container>
            )}
          </nldd-container>
        </nldd-container>
        {/* Prominent message/prompt button — always visible. The card wraps
            everything in its own click-to-expand handler, and nldd-button's
            click bubbles same as a native button would, so `OwnClicks`
            stops it before it reaches the card. */}
        <OwnClicks layout="row" width="fit-content" gap="4" vertical-alignment="center">
          <NlddButton
            text={person.is_agent ? 'Prompt' : 'Bericht'}
            startIcon={person.is_agent ? 'terminal' : 'message-rectangle-text'}
            compactBelowSm
            // Transparent, not tinted: this is one action per row, and a
            // filled button on every row competes with the names for
            // attention. It keeps its own hover and focus state.
            variant="neutral-transparent"
            size="sm"
            onClick={() => setMessageOpen(true)}
          />
          {/* The card holds its own links and buttons, so it cannot be one
              itself; this is its disclosure control for the keyboard. */}
          <NlddIconButton
            icon={expanded ? 'chevron-up' : 'chevron-down'}
            accessibleLabel={`${person.naam}: ${expanded ? 'inklappen' : 'uitklappen'}`}
            variant="neutral-transparent"
            size="sm"
            onClick={() => setExpanded(!expanded)}
          />
        </OwnClicks>
      </nldd-container>

      {/* Expanded details. nldd-divider draws the section separator (see the
          list-with-rows and page-with-sections patterns); the previous inline
          style invented a --semantics-border-color token that does not exist
          in the design system, so its hardcoded #e2e8f0 fallback was always
          the color actually applied. */}
      {expanded && (
        <>
          <nldd-spacer size="12" />
          <nldd-divider />
          <nldd-spacer size="12" />
          <nldd-container>
          <PersonDetails person={person} showPlacementActions={showPlacementActions} />

          {/* Edit button. Same divider fix as above: nldd-divider instead of
              an invented border-color token. */}
          {onEditPerson && (
            <>
              <nldd-spacer size="8" />
              <nldd-divider />
              <OwnClicks
                layout="row"
                horizontal-alignment="right"
                padding-top="8"
              >
                <NlddButton
                  text="Bewerken"
                  startIcon="pencil"
                  variant="neutral-transparent"
                  size="sm"
                  onClick={() => onEditPerson(person)}
                />
              </OwnClicks>
            </>
          )}
          </nldd-container>
        </>
      )}

      <SendMessageModal
        open={messageOpen}
        onClose={() => setMessageOpen(false)}
        recipient={person}
      />
    </Card>
  );
}

/** Het e-mailadres als tekst waar je op klikt om het te kopiëren. */
function CopyEmailButton({ text, onClick }: { text: string; onClick: (e: React.MouseEvent) => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', (e) => onClick(e as unknown as React.MouseEvent));
  return (
    <>
      <Icon name="envelope" size="xs" />
      <nldd-text size="xs" color="secondary">
        <p><nldd-button ref={ref} text={text} appearance="neutral-transparent" size="inherit" /></p>
      </nldd-text>
    </>
  );
}
