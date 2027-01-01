import { useState, useRef, useEffect, useCallback, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useNlddEvent } from '@/components/nldd/events';
import { useCurrentPerson } from '@/contexts/CurrentPersonContext';
import { useVocabulary } from '@/contexts/VocabularyContext';
import { useAuth } from '@/contexts/AuthContext';
import { ChoiceMenuButton } from '@/components/nldd/ChoiceMenuButton';
import { VOCABULARY_LABELS, type VocabularyId } from '@/vocabulary';
import { NotificationBell } from '@/components/common/NotificationBell';
import { ChatToggleButton } from '@/components/chat/ChatToggleButton';
import { useManagedEenheden } from '@/hooks/useOrganisatie';
import { useInitiatief } from '@/hooks/useInitiatieven';
import { formatOrganisatieType, formatFunctie, type Person } from '@/types';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { isCurrentPath } from '@/utils/navigation';
import { MEER_PATH, usePhoneTabs } from './phoneTabs';
import { useUIStore } from '@/store/ui';
import { fotoUrl } from '@/api/smoelenboek';
import { useZichtbareFotos } from '@/hooks/useSmoelenboek';

const VOCABULARY_OPTIONS = (Object.keys(VOCABULARY_LABELS) as VocabularyId[]).map((id) => ({ value: id, label: VOCABULARY_LABELS[id] }));

const pageTitles: Record<string, string> = {
  '/meer': 'Meer',
  '/': 'Inbox',
  '/corpus': 'Corpus',
  '/tasks': 'Taken',
  '/people': 'Personen',
  '/organisatie': 'Organisatie',
  '/parlementair': 'Kamerstukken',
  '/debatten': 'Debatten',
  '/opdrachten': 'Opdrachten & Subsidies',
  '/admin': 'Beheer',
  '/instellingen': 'Instellingen',
  '/auditlog': 'Auditlog',
  '/search': 'Zoeken',
  '/docs': 'Handleiding',
  '/initiatieven': 'Initiatieven',
  '/samenwerkingsverbanden': 'Samenwerkingsverbanden',
  '/smoelenboek': 'Smoelenboek',
  '/orgplaat': 'Orgplaat',
  '/share-target': 'Nieuwe lead',
  // A node detail page lives under Corpus. Without an entry the bar fell back
  // to "Bouwmeester", which named the app rather than the page and left the
  // route's only real title to an h2 in the body.
  '/nodes': 'Corpus',
};

/** Shorter, for the titles that do not fit beside the buttons on a phone. */
const phonePageTitles: Record<string, string> = {
  '/opdrachten': 'Opdrachten',
  '/samenwerkingsverbanden': 'Samenwerking',
};

/**
 * Breakpoint helpers.
 *
 * nldd-container has no responsive visibility: `hide-above` / `hide-below` are
 * attributes of the CELL components, and on a container they are silently
 * ignored, which is how three of these ended up doing nothing. A matchMedia
 * hook is honest about being app-level logic rather than pretending the
 * container supports it.
 */
function useWiderThan(px: number): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(`(min-width: ${px}px)`).matches);
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${px}px)`);
    const onChange = () => setMatches(mq.matches);
    mq.addEventListener('change', onChange);
    setMatches(mq.matches);
    return () => mq.removeEventListener('change', onChange);
  }, [px]);
  return matches;
}

function ShowAbove({ width, slot, children }: { width: number; slot?: string; children: ReactNode }) {
  if (!useWiderThan(width)) return null;
  return slot ? <span slot={slot}>{children}</span> : <>{children}</>;
}

function ShowBelow({ width, slot, children }: { width: number; slot?: string; children: ReactNode }) {
  if (useWiderThan(width)) return null;
  return slot ? <span slot={slot}>{children}</span> : <>{children}</>;
}

/**
 * Local-development person switcher, shown only when OIDC is not configured.
 *
 * A list you filter by typing, which the design system models directly; no
 * text input, filter and document mousedown listener of our own.
 */
function DevPersonPicker({
  people,
  currentPerson,
  onPick,
}: {
  people: Person[];
  currentPerson: Person | null | undefined;
  onPick: (id: string | null) => void;
}) {
  // nldd-dropdown, not nldd-combo-box. The combo-box is "a text input with
  // autocomplete": it shows the chosen value as editable, spell-checked text
  // with a clear button beside it. Picking one of a fixed list of people is a
  // select, and the dropdown wraps a native one, so the browser keeps the
  // keyboard handling and the accessibility.
  //
  // The listener sits on the DROPDOWN, not on the slotted <select>. React's
  // onChange does not fire there: its synthetic event system never reaches a
  // native control slotted into a custom element. The dropdown re-emits the
  // change itself, with the value in `detail`.
  const ref = useRef<HTMLElement>(null);
  // The dropdown also emits `change` when its options are rebuilt (the
  // people list loading), and picking now reloads the app as that person.
  // Only a change that follows the user's own click or key counts.
  const userIsPicking = useRef(false);
  useNlddEvent(ref, 'pointerdown', () => {
    userIsPicking.current = true;
  });
  useNlddEvent(ref, 'keydown', () => {
    userIsPicking.current = true;
  });
  useNlddEvent(ref, 'change', (event) => {
    if (!userIsPicking.current) return;
    userIsPicking.current = false;
    const value =
      (event as CustomEvent<{ value?: string }>).detail?.value ??
      (event.target as HTMLSelectElement | null)?.value;
    if (value !== undefined && value !== (currentPerson?.id ?? '')) onPick(value || null);
  });

  // The selected person is mirrored onto the <select> rather than passed as
  // `defaultValue`. `people` arrives from a query, so on the first render the
  // list is empty and a default freezes on "" — after a reload the header read
  // "Kies persoon" while the app was signed in as someone. Assigning `value`
  // once the matching <option> exists is what makes it stick.
  const selectRef = useRef<HTMLSelectElement>(null);
  const currentPersonId = currentPerson?.id ?? '';
  useEffect(() => {
    const select = selectRef.current;
    if (select && select.value !== currentPersonId) {
      select.value = currentPersonId;
    }
  }, [currentPersonId, people]);

  return (
    <nldd-dropdown
      ref={ref}
      accessible-label="Persoon kiezen (ontwikkelmodus)"
      width="200px"
    >
      <select ref={selectRef}>
        <option value="">Geen persoon (alles toegestaan)</option>
        {people.map((person) => (
          <option key={person.id} value={person.id}>
            {person.naam}
            {person.functie ? ` — ${formatFunctie(person.functie)}` : ''}
          </option>
        ))}
      </select>
    </nldd-dropdown>
  );
}

export function Header() {
  const location = useLocation();
  const navigate = useNavigate();
  const { currentPerson, currentPersonId, setDevPersonId, people } = useCurrentPerson();
  const { vocabularyId, setVocabularyId } = useVocabulary();
  const { oidcConfigured } = useAuth();
  const { data: fotos } = useZichtbareFotos();
  const eigenFoto = currentPerson ? fotos?.[currentPerson.id] : undefined;
  const isPhone = useIsPhone();
  const { rest, bottom } = usePhoneTabs();
  const phoneAction = useUIStore((s) => s.phoneAction);
  const toggleMobileSidebar = useUIStore((s) => s.toggleMobileSidebar);

  const { data: managedEenheden } = useManagedEenheden(currentPersonId ?? undefined);

  const pathBase = '/' + (location.pathname.split('/')[1] || '');
  const eenheidTitle = (() => {
    const first = managedEenheden?.[0];
    if (first) {
      const label = formatOrganisatieType(first.type);
      return `Overzicht ${label.toLowerCase()}`;
    }
    return 'Overzicht eenheid';
  })();
  // On an initiatief page "Initiatieven › <naam>" is one title, so the page
  // itself needs no heading with the name.
  const initiatiefId = location.pathname.match(/^\/initiatieven\/([0-9a-f-]{36})/)?.[1];
  const { data: initiatief } = useInitiatief(initiatiefId);
  const storedPhoneTitle = useUIStore((s) => s.phoneTitle);
  const phoneTitle = isPhone ? storedPhoneTitle : null;
  const title = phoneTitle ? phoneTitle.title : pathBase === '/eenheid-overzicht'
    ? eenheidTitle
    : initiatiefId && initiatief
      ? isPhone ? initiatief.naam : `${pageTitles[pathBase]} › ${initiatief.naam}`
      : (isPhone && phonePageTitles[pathBase]) || pageTitles[pathBase] || 'Bouwmeester';

  // The filtered list someone came from, set by the links to a node.
  const fromCorpus = (location.state as { fromCorpus?: string } | null)?.fromCorpus;

  // Detail pages get a back affordance to the list they belong to.
  const backTarget = phoneTitle?.back ?? (/^\/nodes\/.+/.test(location.pathname)
    ? { text: 'Corpus', href: fromCorpus ?? '/corpus' }
    : /^\/initiatieven\/.+/.test(location.pathname)
      ? { text: 'Initiatieven', href: '/initiatieven' }
      : /^\/samenwerkingsverbanden\/.+/.test(location.pathname)
        ? { text: 'Samenwerking', href: '/samenwerkingsverbanden' }
        : /^\/orgplaat\/.+\/vergelijken/.test(location.pathname)
        ? { text: 'Orgplaat', href: location.pathname.replace(/\/vergelijken\/?$/, '') }
        : isPhone && [...rest, ...bottom].some((item) => isCurrentPath(pathBase, item.to))
          ? { text: 'Meer', href: MEER_PATH }
          : null);

  // `back-href` would trigger a full page load, so the bar fires `back` instead
  // and the router handles it. Bound here only: the event bubbles, and binding
  // it on an ancestor as well would run the handler twice for one press.
  const barRef = useRef<HTMLElement>(null);
  const backHref = backTarget?.href;
  const handleBack = useCallback(() => {
    if (backHref) navigate(backHref);
  }, [navigate, backHref]);
  useNlddEvent(barRef, 'back', backTarget ? handleBack : undefined);

  const publiekPad = initiatiefId && initiatief?.public_page_enabled && initiatief.slug ? `/c/${initiatief.slug}` : null;

  return (
    // The bar renders the h1 itself and, on a detail page, the back
    // affordance.
    <nldd-top-title-bar
      ref={barRef}
      text={title}
      {...(backTarget ? { 'back-text': backTarget.text } : {})}
      // On a phone there is no list pane beside this one, so the split view
      // must leave the back button in view.
      {...(backTarget && isPhone ? { 'back-in-pane': true } : {})}
    >
      <>
        {/* Only shown while the sidebar is a sheet; above lg the pane is
            visible, and on a phone the bar at the bottom does this. */}
        {!isPhone && (
          <ShowBelow width={1024} slot="toolbar">
            <NlddIconButton
              icon="menu"
              accessibleLabel="Navigatie openen"
              onClick={toggleMobileSidebar}
            />
          </ShowBelow>
        )}
        {/* The vocabulary: set once and rarely changed, so a quiet button with a
            menu, as high as the ones beside it. */}
        <ShowAbove width={640} slot="toolbar">
          <ChoiceMenuButton
            value={vocabularyId}
            onChange={setVocabularyId}
            options={VOCABULARY_OPTIONS}
            accessibleLabel="Woordenlijst"
            variant="neutral-transparent"
            placement="bottom-end"
          />
        </ShowAbove>

        {/* Only where the title keeps its room beside one more button. The
            link is on the Updates tab as well. */}
        {publiekPad && (
          <ShowAbove width={1024} slot="toolbar">
            <NlddIconButton
              icon="globe"
              accessibleLabel="Publieke pagina openen"
              href={publiekPad}
              target="_blank"
            />
          </ShowAbove>
        )}

        {/* On a phone the Inbox tab counts them, and lists the same ones. */}
        {!isPhone && <NotificationBell slot="toolbar" />}

        {/* Search. An icon button like the other toolbar actions: a labelled
            button here competed with the page title and the profile picker for
            the same row, and the magnifier is the one icon nobody has to
            learn. The shortcut stays in the accessible name. Not on the search
            page, which has the field itself. */}
        {location.pathname !== '/search' && (
          <NlddIconButton
            slot="toolbar"
            icon="magnifier"
            accessibleLabel="Zoeken (sneltoets /)"
            onClick={() => useUIStore.getState().setSearchModalOpen(true)}
          />
        )}

        <ChatToggleButton slot="toolbar" />
        {/* The one thing to add on this page; see usePhoneAction. A plain icon
            like the ones beside it, in the theme color. */}
        {isPhone && phoneAction && (
          <NlddIconButton slot="toolbar" icon="plus" variant="accent-transparent" accessibleLabel={phoneAction.text} onClick={phoneAction.onClick} />
        )}

        {/* Dev-mode person picker (only when OIDC is not configured) */}
        {!oidcConfigured ? (
          <ShowAbove width={641} slot="toolbar">
            <DevPersonPicker
              people={people}
              currentPerson={currentPerson}
              onPick={setDevPersonId}
            />
          </ShowAbove>
        ) : (
          // The name is in the avatar's own tooltip. Not on a phone: it does
          // nothing there, and the buttons beside it need the room.
          <ShowAbove width={640} slot="toolbar">
            <nldd-avatar
              size="24"
              {...(currentPerson ? { name: currentPerson.naam } : { icon: 'person' })}
              {...(currentPerson && eigenFoto ? { src: fotoUrl(currentPerson.id, eigenFoto) } : {})}
            />
          </ShowAbove>
        )}
      </>
    </nldd-top-title-bar>
  );
}
