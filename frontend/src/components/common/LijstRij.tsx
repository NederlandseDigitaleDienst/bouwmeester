import { Fragment, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { cellText } from '@/components/inbox/cellText';
import type { MenuAction } from '@/components/nldd/ActionMenu';
import { orUndef, useNlddEvent } from '@/components/nldd/events';
import { isModifiedClick } from '@/components/nldd/NlddLink';
import { RowActions } from '@/components/nldd/RowActions';
import { useIntent } from '@/hooks/useIntent';
import { useIsPhone } from '@/hooks/useMediaQuery';
import type { EntityColor, Werkgever } from '@/types';
import { WerkgeverTag } from '@/components/people/WerkgeverTag';
import { Badge } from './Badge';
import { InDelen } from './InDelen';
import { useIsSmal } from './smal';

interface Label {
  tekst: string;
  kleur?: EntityColor;
  title?: string;
}

export interface LijstRijProps {
  /** What it is. */
  titel: string;
  /** An icon or an avatar before the title, as `nldd-icon-cell` or `nldd-cell`. */
  vooraan?: ReactNode;
  /** The kind of thing, in its own color. Only where the list mixes kinds. */
  soort?: Label | null;
  /** What else there is to know, in one line under the title. Empty ones are left out. */
  feiten?: (string | false | null | undefined)[];
  /** The start of a longer text, behind the facts. Left out where a row is narrow, because there it pushes the next row away. */
  tekst?: string | null;
  /** Small tags at the end of that line. */
  tags?: string[];
  /** Who employs this person, on the right as in `PersonRow`, or before the facts where there is no room. */
  werkgever?: Werkgever;
  /** How it stands, on the right. `null` keeps the place free, so the rows line up. */
  status?: Label | null;
  /** The date that matters, at the far right. `null` keeps the place free. */
  datum?: { tekst: string; laat?: boolean; onder?: string } | null;
  /** The address of what the row opens: cmd-click opens a tab. */
  to?: string;
  /** Opens it in place. With `to` as well, a plain click does this. */
  onOpen?: () => void;
  /** A page outside the app that the row opens, in a new tab. */
  extern?: string;
  onIntent?: () => void;
  /** The circle that checks it off, before everything else. */
  afvinken?: { af: boolean; onToggle: () => void };
  /** Opens what is under the row, before everything else. What it shows is a row of its own after this one. */
  uitklap?: { open: boolean; onToggle: () => void; wat: string };
  /** Picking several rows. While `bezig` on a phone the whole row is the checkbox. */
  keuze?: { gekozen: boolean; bezig: boolean; onToggle: () => void };
  /** The one thing done so often that it is on the row itself; on a phone it leads the menu. */
  knop?: { tekst: string; icon: string; onClick: () => void; disabled?: boolean };
  /**
   * One thing that is done at once and can be undone, as an icon at the end and
   * at every width. In place of `acties`, so there is never more than one thing
   * to the right of the date.
   */
  icoonKnop?: { tekst: string; icon: string; onClick: () => void };
  /** Everything else, behind three dots. Empty: other rows of this list have some, so their place stays free. */
  acties?: MenuAction[];
  /** It is open in the column beside the list. */
  huidig?: boolean;
  /** It is over: in the quiet color. */
  gedempt?: boolean;
}

/**
 * One thing in a list, the same everywhere and at every width: on the left what
 * it is, with the facts in one line below, on the right how it stands and when.
 *
 * There is no column in between. The eye would have to look for it on every
 * row, and a phone has no room for it (pattern `list` of the design system).
 */
export function LijstRij({
  titel, vooraan, soort, feiten = [], tekst, tags = [], werkgever, status, datum, to, extern, onOpen, onIntent,
  uitklap, afvinken, keuze, knop, icoonKnop, acties, huidig = false, gedempt = false,
}: LijstRijProps) {
  const phone = useIsPhone();
  const smal = useIsSmal();
  const navigate = useNavigate();
  const rowRef = useRef<HTMLElement>(null);
  const uitklapRef = useRef<HTMLElement>(null);
  const checkRef = useRef<HTMLElement>(null);
  const pickRef = useRef<HTMLElement>(null);
  const openRef = useRef<HTMLElement>(null);
  const knopRef = useRef<HTMLElement>(null);
  const icoonKnopRef = useRef<HTMLElement>(null);

  const rowPicks = phone && !!keuze?.bezig;
  useNlddEvent(rowRef, 'change', rowPicks ? keuze?.onToggle : undefined);
  useNlddEvent(pickRef, 'change', keuze?.onToggle);
  useNlddEvent(uitklapRef, 'click', uitklap?.onToggle);
  useNlddEvent(checkRef, 'click', afvinken?.onToggle);
  useNlddEvent(knopRef, 'click', knop?.onClick);
  useNlddEvent(icoonKnopRef, 'click', icoonKnop?.onClick);
  useNlddEvent(openRef, 'click', extern ? undefined : (event) => {
    if (to && isModifiedClick(event as MouseEvent)) return;
    if (to) event.preventDefault();
    if (onOpen) onOpen();
    else if (to) navigate(to);
  });
  useIntent(openRef, () => onIntent?.());

  const regel = cellText([...feiten, !smal && tekst].filter(Boolean).join(' · '));
  const statusLabel = status && <Badge color={status.kleur} title={status.title}>{status.tekst}</Badge>;
  const onderNaam = !!soort || !!regel || tags.length > 0 || (smal && (!!status || !!werkgever));
  const quiet = gedempt ? { color: 'secondary' as const } : {};
  const menu: MenuAction[] = phone && knop
    ? [{ text: knop.tekst, icon: knop.icon, onSelect: knop.onClick, disabled: knop.disabled }, ...(acties ?? [])]
    : acties ?? [];
  const opens = !!to || !!onOpen || !!extern;

  // Nothing to open or do here, while the rows around it end in an arrow or a
  // menu: keep that place free, so the dates stay under each other.
  const houdtPlaats = !opens && !knop && !icoonKnop && menu.length === 0 && (!!datum || !!werkgever);

  const inhoud = (
    <>
      {vooraan}
      {vooraan && <nldd-spacer-cell size="12" />}
      <nldd-text-cell text={cellText(titel)} min-width="80px" hyphens {...quiet}>
        {onderNaam && (
          <p slot="supporting-text">
            {soort && <><Badge color={soort.kleur} dot title={soort.title}>{soort.tekst}</Badge>{' '}</>}
            {smal && statusLabel && <>{statusLabel}{' '}</>}
            {smal && werkgever && <><WerkgeverTag werkgever={werkgever} />{' '}</>}
            {regel}
            {tags.slice(0, 3).map((tag) => (
              <Fragment key={tag}>{' '}<nldd-tag text={tag} color="neutral" size="sm" /></Fragment>
            ))}
            {tags.length > 3 && ` +${tags.length - 3}`}
          </p>
        )}
      </nldd-text-cell>
      {!smal && werkgever && (
        <>
          <nldd-spacer-cell size="8" />
          <nldd-cell><WerkgeverTag werkgever={werkgever} /></nldd-cell>
        </>
      )}
      {!smal && status !== undefined && (
        <>
          <nldd-spacer-cell size="12" />
          <nldd-cell width="128px" horizontal-alignment="right">{statusLabel}</nldd-cell>
        </>
      )}
      {(smal ? datum : datum !== undefined) && (
        <>
          <nldd-spacer-cell size="8" />
          <nldd-text-cell
            {...(smal ? { width: 'fit-content', 'min-width': 'max-content' } : { width: '104px' })}
            size="sm"
            horizontal-alignment="right"
            text={datum?.tekst ?? ''}
            {...(datum?.onder ? { 'supporting-text': datum.onder } : {})}
            color={datum?.laat ? 'critical' : 'secondary'}
          />
        </>
      )}
    </>
  );

  if (rowPicks && keuze) {
    return (
      <nldd-list-item key="pick" ref={rowRef} checkbox checked={orUndef(keuze.gekozen)} selected={orUndef(keuze.gekozen)}>
        <nldd-cell><nldd-checkbox decorative checked={orUndef(keuze.gekozen)} /></nldd-cell>
        <nldd-spacer-cell size="12" />
        {inhoud}
      </nldd-list-item>
    );
  }

  return (
    <nldd-list-item key="open" selected={orUndef(keuze?.gekozen || huidig)}>
      {uitklap && (
        <nldd-list-item-segment ref={uitklapRef} button width="fit-content" expanded={orUndef(uitklap.open)} disclosure accessible-label={`${uitklap.wat}: ${titel}`}>
          <nldd-icon-cell icon={uitklap.open ? 'chevron-up' : 'chevron-down'} size="20" color="secondary" />
        </nldd-list-item-segment>
      )}
      {afvinken && (
        <nldd-list-item-segment
          ref={checkRef}
          button
          accessible-label={`${afvinken.af ? 'Markeer als niet afgerond' : 'Markeer als afgerond'}: ${titel}`}
        >
          <nldd-icon-cell
            icon={afvinken.af ? 'check-mark-circle' : 'circle'}
            color={afvinken.af ? 'secondary' : 'accent'}
          />
        </nldd-list-item-segment>
      )}
      {keuze && !phone && (
        <nldd-list-item-segment ref={pickRef} checkbox checked={orUndef(keuze.gekozen)} accessible-label={`Selecteer ${titel}`}>
          <nldd-cell><nldd-checkbox decorative checked={orUndef(keuze.gekozen)} /></nldd-cell>
        </nldd-list-item-segment>
      )}
      <nldd-list-item-segment ref={openRef} width="full" {...(extern ? { href: extern, target: '_blank' } : to ? { href: to } : opens ? { button: true } : {})}>
        {inhoud}
        {opens && (extern || (menu.length === 0 && !knop && !icoonKnop)) && (
          <>
            <nldd-spacer-cell size={acties ? '12' : '8'} />
            <nldd-icon-cell icon={extern ? 'external-link' : 'chevron-right'} size="20" color="secondary" />
            {/* As wide as the three dots of the rows around it. */}
            {acties && <nldd-spacer-cell size="12" />}
          </>
        )}
        {houdtPlaats && <nldd-spacer-cell size={acties ? '44' : '28'} />}
      </nldd-list-item-segment>
      {knop && !phone && (
        <nldd-list-item-segment ref={knopRef} button disabled={orUndef(knop.disabled)} accessible-label={`${knop.tekst}: ${titel}`}>
          <nldd-text-cell width="fit-content" text={knop.tekst} />
        </nldd-list-item-segment>
      )}
      {icoonKnop && (
        <nldd-list-item-segment ref={icoonKnopRef} button accessible-label={`${icoonKnop.tekst}: ${titel}`}>
          <nldd-icon-cell icon={icoonKnop.icon} size="20" color="secondary" />
        </nldd-list-item-segment>
      )}
      <RowActions rowName={titel} actions={menu} />
    </nldd-list-item>
  );
}

/** Every list of the app: one box of `LijstRij`, a screenful at a time. */
export function Lijst<T>({ rijen, label, wat, children }: {
  rijen: T[];
  /** What is in it, for a screen reader. */
  label: string;
  /** The same in the plural, for "Nog 20 taken". */
  wat: string;
  /** Draws one row, with its `key`. */
  children: (rij: T) => ReactNode;
}) {
  return (
    <InDelen rows={rijen} wat={wat}>
      {(shown) => (
        <nldd-list appearance="box-base" accessible-label={label}>
          {shown.map(children)}
        </nldd-list>
      )}
    </InDelen>
  );
}
