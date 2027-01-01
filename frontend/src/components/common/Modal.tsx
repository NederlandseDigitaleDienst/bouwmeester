import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useIsPhone } from '@/hooks/useMediaQuery';
import { ConfirmDialog } from './ConfirmDialog';
import { FormStep } from './FormStep';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { SmalContext } from './smal';
import { useUIStore } from '@/store/ui';
import { guardLeaving } from '@/utils/leaving';
import { orUndef, useNlddEvent, useNlddOverlay, type NlddOverlayElement } from '@/components/nldd/events';

/** Window width per size step. */
const SIZE_WIDTH = {
  sm: 'min(448px, calc(100vw - 32px))',
  md: 'min(512px, calc(100vw - 32px))',
  lg: 'min(672px, calc(100vw - 32px))',
  xl: 'min(896px, calc(100vw - 32px))',
} as const;

/** Breedte van een zijpaneel per stap. De sheet begrenst zelf tot het scherm. */
const SHEET_WIDTH = { sm: '448px', md: '512px', lg: '672px', xl: '896px' } as const;

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  closeable?: boolean;
  headerIcon?: ReactNode;
  entityLabel?: string;
  /** Small back-link above the title for modal stacking navigation */
  backLabel?: string;
  onBack?: () => void;
  /**
   * Waar het venster staat. Standaard in het midden. `left` en `right` maken
   * er een paneel van over de volle hoogte aan die kant, zodat wat ernaast
   * staat (een kaartje op een bord) in beeld blijft. Een zijpaneel sluit
   * altijd bij een klik ernaast, dus niet combineren met `closeable={false}`.
   */
  placement?: 'center' | 'left' | 'right';
  /** The id of what this window shows, when another of its kind can take its place. */
  showsId?: string | null;
  /** As the third column beside the list, where `useKolom` says there is room. Not modal: the list stays in use. */
  kolom?: boolean;
  /**
   * Knoppen in de titelbalk, links van Sluit. Elk element heeft
   * `slot="toolbar"` nodig (NlddButton heeft daar een prop voor).
   */
  toolbar?: ReactNode;
  /** De tekst van de sluitknop rechtsboven. Standaard "Sluit". */
  dismissText?: string;
  /**
   * Een veld om de titel ter plekke te bewerken. Zolang het er is, staat het
   * in de kop op de plek van de titelbalk: die balk toont alleen tekst en
   * heeft geen plek voor een invoerveld. De balk blijft gemount (verborgen),
   * zodat Sluiten en Terug daarna gewoon blijven werken.
   */
  titleEditor?: ReactNode;
  /**
   * Voor inhoud die het venster zelf vult en zelf scrolt, zoals een gesprek in
   * `nldd-messenger`: die staat dan direct in de pagina, zonder de marge
   * eromheen, en het venster krijgt een vaste hoogte. Een `footer` hoort
   * daar niet bij, die zit in de inhoud.
   */
  fill?: boolean;
  /**
   * For a window about one thing (a lead, a task): the title stands large above
   * the content, with what it is (`entityLabel`) over it, and moves into the
   * bar once it scrolls away. Without it the title is only in the bar, which
   * suits a form.
   */
  largeTitle?: boolean;
  /** Status and the like, right under the large title. */
  titleTags?: ReactNode;
  /**
   * Een formulier: de terugknop sluit het formulier en verlaat de pagina
   * niet. Is er iets ingevuld, dan vragen terug, Escape, een klik ernaast en
   * de sluitknop (`dismissText="Annuleer"`) eerst of het weg mag. Opslaan
   * roept zelf zijn eigen functie aan en vraagt niets.
   */
  form?: boolean;
  /** Of er iets is ingevuld, als het formulier dat zelf weet. Anders telt elke wijziging in een veld. */
  dirty?: boolean;
  /**
   * Waar terug heen gaat als het formulier een stand is van een venster dat
   * zelf open blijft, zoals Bewerken in een lead. Standaard `onClose`.
   */
  onLeaveForm?: () => void;
}

/** Hoogte van een venster met `fill`. Het venster begrenst zelf tot het scherm. */
const FILL_HEIGHT = '720px';

/** Het element met de focus, ook als dat in een shadow root zit (de knop in een nldd-button). */
function focusNu(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/**
 * Na sluiten de focus terug naar waar hij vandaan kwam: de knop die het
 * venster opende. Sluit het venster met hide(), dan doet de browser dat zelf
 * (een modale `<dialog>` onthoudt het). Maar een venster dat bij sluiten uit
 * de DOM gaat (`{open && <Modal open ...>}`, zoals Taak toevoegen en Op naam
 * zetten?) wordt nooit gesloten, alleen weggehaald, en dan valt de focus op
 * de body. Dat vangen we hier op, en alleen dan: staat de focus al ergens
 * anders, dan blijft hij daar.
 *
 * Bij openen onthouden, voordat het venster de focus pakt: dit effect staat
 * daarom voor useNlddOverlay, dat show() aanroept.
 */
function useFocusTerug(windowRef: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    if (!open) return;
    const vandaan = focusNu();
    const venster = windowRef.current;
    if (!(vandaan instanceof HTMLElement) || vandaan === document.body) return;
    return () => {
      // Een microtaak later: dan is het venster weg of heeft de browser bij
      // hide() de focus al teruggezet.
      queueMicrotask(() => {
        const nu = document.activeElement;
        const kwijt = !nu || nu === document.body || (!!venster && venster.contains(nu));
        if (kwijt && vandaan.isConnected) vandaan.focus();
      });
    };
  }, [open, windowRef]);
}

/**
 * Of iemand iets in een veld van het venster heeft gewijzigd. De velden van
 * het designsysteem melden dat met een event dat omhoog komt, dus het
 * formulier hoeft niets bij te houden. `select` telt alleen van een
 * keuzeveld: de browser stuurt hem ook bij het selecteren van tekst.
 */
function useTouched(windowRef: RefObject<HTMLElement | null>, active: boolean) {
  const touched = useRef(false);
  useEffect(() => {
    touched.current = false;
    const el = windowRef.current;
    if (!active || !el) return;
    const mark = (event: Event) => {
      if (event.type !== 'select' || event instanceof CustomEvent) touched.current = true;
    };
    const types = ['input', 'change', 'select', 'drop'];
    types.forEach((type) => el.addEventListener(type, mark));
    return () => types.forEach((type) => el.removeEventListener(type, mark));
  }, [windowRef, active]);
  return touched;
}

/**
 * `nldd-window` + `nldd-page` as a modal dialog.
 *
 * The window is a native `<dialog>`, always modal, so the browser owns four
 * things a caller never has to: the backdrop, the top layer (stacking needs no
 * z-index of its own), the focus trap, and Escape.
 *
 * The title bar is `nldd-top-title-bar` in the page's sticky header, which
 * supplies the heading, the back affordance and the dismiss button, each with
 * its own accessible name.
 *
 * Links of rechts is het geen zwevend venster maar een `nldd-sheet`: die loopt
 * over de volle hoogte (op de overlay-marge na) en wordt op een smal scherm
 * vanzelf een paneel van onderen. Een `nldd-window` kan dat niet, die is
 * begrensd op de hoogte van het scherm min twee keer de marge en bleef
 * daardoor bovenaan plakken met onderin een strook pagina.
 */
export function Modal(props: ModalProps) {
  // Een ander element (sheet of window) betekent een nieuwe open-cyclus: de
  // effecten hieronder moeten opnieuw lopen, anders blijft het nieuwe element
  // dicht terwijl `open` al true is. De key regelt dat.
  const phone = useIsPhone();
  // Op de telefoon schuift ook een gewoon venster als sheet van onderen in
  // beeld, behalve een venster dat bij openen al niet weg mag. De keuze ligt
  // vast zolang het open is: een ander element wist een half ingevuld
  // formulier, en zowel draaien van het toestel als `closeable` tijdens het
  // opslaan zou die wissel geven.
  const wantsSheet = phone && props.closeable !== false;
  const [asSheet, setAsSheet] = useState(wantsSheet);
  if (!props.open && asSheet !== wantsSheet) setAsSheet(wantsSheet);
  const centered = !props.placement || props.placement === 'center';
  const placement = centered && asSheet ? 'bottom' : props.placement;
  return <ModalOverlay key={props.kolom ? 'kolom' : placement && placement !== 'center' ? 'sheet' : 'window'} {...props} placement={placement} />;
}

type OverlayProps = Omit<ModalProps, 'placement'> & { placement?: ModalProps['placement'] | 'bottom' };

/**
 * Inside the third column. A window opened from there goes to the document root:
 * left in the column, the split view hides the way out in its title bar too.
 */
const InKolomContext = createContext(false);

function ModalOverlay({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
  closeable = true,
  headerIcon: _headerIcon,
  entityLabel,
  backLabel,
  onBack,
  placement = 'center',
  kolom = false,
  showsId,
  toolbar,
  dismissText = 'Sluit',
  titleEditor,
  fill = false,
  form = false,
  dirty,
  onLeaveForm,
  largeTitle = false,
  titleTags,
}: OverlayProps) {
  const windowRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLElement>(null);
  const openedAt = useRef(0);
  const headingId = useId();

  const touched = useTouched(windowRef, open && form);
  const unsaved = useCallback(() => form && (dirty ?? touched.current), [form, dirty, touched]);
  /** What happens after "Weggooien", while that question is on screen. */
  const [asking, setAsking] = useState<(() => void) | null>(null);
  if (asking && !(open && form)) setAsking(null);

  const handleClose = useCallback(() => {
    // Suppress the close for the first 250ms after opening. Without this, a
    // synthetic click that follows a drag-and-drop (Outlook on Windows/Citrix)
    // lands on the freshly opened window and closes it before the user sees it.
    // Kept from the previous implementation: it was reported from the field.
    // The element has closed itself by now, so a refused close shows it again;
    // otherwise a tap beside a sheet that is saving hides it, error and all.
    if (Date.now() - openedAt.current < 250 || !closeable) {
      (windowRef.current as NlddOverlayElement | null)?.show?.();
      return;
    }
    if (unsaved()) {
      (windowRef.current as NlddOverlayElement | null)?.show?.();
      setAsking(() => onClose);
      return;
    }
    onClose();
  }, [closeable, onClose, unsaved]);

  const handleDismiss = () => {
    if (unsaved()) setAsking(() => onClose);
    else onClose();
  };

  const inKolom = useContext(InKolomContext);
  const inspectorHost = useUIStore((s) => s.inspectorHost);
  const chatOpen = useUIStore((s) => s.chatOpen);
  useEffect(() => {
    if (!open) return;
    return guardLeaving((next) => (unsaved() ? setAsking(() => next) : next()), showsId);
  }, [open, unsaved, showsId]);

  const handleHistoryBack = () => {
    const leave = onLeaveForm ?? onClose;
    if (closeable && !asking && !unsaved()) {
      leave();
      return false;
    }
    // Back while the question is on screen answers it: keep editing.
    if (closeable) setAsking(asking ? null : () => leave);
    return true;
  };

  // Remember when this became visible, for the guard above. In an effect, not
  // during render: a render may run more than once per commit (and does under
  // StrictMode), so a timestamp written there can be re-stamped by a re-render
  // that has nothing to do with opening, and the guard would then swallow a
  // click the user meant.
  //
  // This has to stand BEFORE useNlddOverlay: effects run in the order they are
  // declared, and the overlay's effect is the one that calls show(). Stamped
  // afterwards, the window would be on screen for one effect longer with
  // openedAt still at 0, and a click arriving in that gap reads as 250ms past
  // an open that had not happened yet. That gap is exactly the one the guard
  // exists for.
  useEffect(() => {
    openedAt.current = open ? Date.now() : 0;
  }, [open]);

  useFocusTerug(windowRef, open);

  useNlddOverlay(windowRef, open, handleClose);

  // The title bar's own dismiss and back buttons.
  useNlddEvent(barRef, 'dismiss', closeable ? handleDismiss : undefined);
  useNlddEvent(barRef, 'back', onBack);

  const content = (
    <SmalContext.Provider value={kolom || size !== 'xl'}>
      <nldd-page
        sticky-header
        {...(kolom ? { ref: windowRef, slot: 'inspector', background: 'base', 'accessible-label': title, hidden: orUndef(chatOpen) } : {})}
        {...(footer ? { 'sticky-footer': true } : {})}
      >
        {titleEditor && !largeTitle && (
          <nldd-container slot="header" padding-inline="16" padding-block="8">
            {titleEditor}
          </nldd-container>
        )}
        <nldd-top-title-bar
          ref={barRef}
          slot="header"
          hidden={!!titleEditor && !largeTitle}
          text={title}
          {...(entityLabel && !largeTitle ? { 'supporting-text': entityLabel } : {})}
          {...(largeTitle ? { 'collapse-anchor': headingId } : {})}
          {...(backLabel && onBack ? { 'back-text': `Terug naar ${backLabel}` } : {})}
          {...(closeable ? { 'dismiss-text': dismissText } : {})}
        >
          {toolbar}
          {/* The split view hides the bar's own way out in a column. */}
          {kolom && (
            <NlddIconButton
              slot="toolbar"
              icon="dismiss"
              accessibleLabel={dismissText}
              variant="neutral-transparent"
              size="sm"
              onClick={handleDismiss}
            />
          )}
        </nldd-top-title-bar>
        {/* `headerIcon` has nowhere to go: nldd-top-title-bar has only a
            `toolbar` slot, beside the dismiss button, and an icon there would
            read as an action rather than as the entity's type. The type is
            already named in `supporting-text`, so the icon is dropped. */}

        {fill ? (
          children
        ) : largeTitle ? (
          <nldd-container padding-inline="24" padding-top="8" padding-bottom="24" gap="24">
            <nldd-container gap="8">
              {/* Stays in place while editing: the bar points at it. */}
              <nldd-title
                id={headingId}
                size="display-4"
                heading-level={2}
                text={title}
                hidden={!!titleEditor}
                {...(entityLabel ? { overline: entityLabel } : {})}
              />
              {titleEditor}
              {titleTags && (
                <nldd-container layout="wrap" gap="8" vertical-alignment="center">{titleTags}</nldd-container>
              )}
            </nldd-container>
            {children}
          </nldd-container>
        ) : (
          <nldd-container padding="24">{children}</nldd-container>
        )}

        {footer && (
          <nldd-container
            slot="footer"
            layout="row"
            gap="12"
            padding-inline="24"
            padding-block="16"
            horizontal-alignment="right"
            vertical-alignment="center"
          >
            {footer}
          </nldd-container>
        )}
      </nldd-page>
    </SmalContext.Provider>
  );

  const guard = form && (
    <>
      <FormStep open={open} onBack={handleHistoryBack} />
      <ConfirmDialog
        open={!!asking}
        onClose={() => setAsking(null)}
        onConfirm={() => {
          setAsking(null);
          asking?.();
        }}
        title="Wijzigingen weggooien?"
        confirmLabel="Weggooien"
        cancelLabel="Verder bewerken"
        variant="danger"
      >
        Wat je hebt ingevuld, is nog niet opgeslagen.
      </ConfirmDialog>
    </>
  );

  if (kolom) {
    return open && inspectorHost ? <>{createPortal(<InKolomContext.Provider value>{content}</InKolomContext.Provider>, inspectorHost)}{guard}</> : null;
  }

  if (placement !== 'center') {
    // Aan de documentwortel, zoals de sheet vraagt: binnen een split view
    // zou hij als flex-kind hoogte van het paneel afsnoepen. Een portal houdt
    // de React-context gewoon vast.
    return createPortal(
      <>
        <nldd-sheet ref={windowRef} accessible-label={title} placement={placement} width={SHEET_WIDTH[size]}>
          {content}
        </nldd-sheet>
        {guard}
      </>,
      document.body,
    );
  }

  const venster = (
    <>
      <nldd-window
        ref={windowRef}
        accessible-label={title}
        centered
        width={SIZE_WIDTH[size]}
        {...(fill ? { height: FILL_HEIGHT } : {})}
        {...(closeable ? {} : { 'no-light-dismiss': true })}
      >
        {content}
      </nldd-window>
      {guard}
    </>
  );
  return inKolom ? createPortal(venster, document.body) : venster;
}
