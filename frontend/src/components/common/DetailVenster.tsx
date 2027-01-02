import { useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { ActionMenu, MenuActionItem, type MenuAction } from '@/components/nldd/ActionMenu';
import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { orUndef } from '@/components/nldd/events';
import { useRecent } from '@/hooks/useRecent';
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard';
import { formatDateLong } from '@/utils/dates';
import { kort } from '@/utils/tekst';
import { AfterPaint } from './AfterPaint';
import { DetailSection } from './DetailSection';
import { Eigenschap, Eigenschappen, TitelVeld, Waarde } from './DetailVelden';
import { EmptyState } from './EmptyState';
import { LoadingSpinner } from './LoadingSpinner';
import { Modal } from './Modal';
import { OngeslagenContext } from './ongeslagen';
import { PreviousWindowContext, rememberTitle } from './vorigVenster';

interface DetailVensterProps {
  /** Wat er open is; een ander id begint met een dicht titelveld. */
  id: string | null;
  open: boolean;
  onClose: () => void;
  /** "Lead", "Taak": klein boven de titel, en in "Lead niet gevonden". */
  soort: string;
  /** Leeg zolang er niets is om te tonen. */
  titel?: string;
  laden?: boolean;
  /** *Titel wijzigen* in het menu. Weglaten als deze persoon dat niet mag, of als er `onBewerken` is. */
  onTitel?: (titel: string) => unknown;
  /** Het adres dat dit venster opent, vanaf `/`; zet *Kopieer link* in het menu. */
  link?: string;
  /** Alleen wat bijzonder is, zoals "Koelkast"; de status zelf is het eerste veld. */
  tags?: ReactNode;
  /** Alleen als het venster het beter weet: wat eronder openstaat, noemt het vanzelf. */
  terugNaar?: string | null;
  /** Waar de terugknop heen gaat; zonder dit sluit hij het venster. */
  onTerug?: () => void;
  placement?: 'left' | 'right';
  /** Naast de lijst in plaats van erover, zie `useKolom`. */
  kolom?: boolean;
  /** `xl` alleen voor een venster met eigen tabs. */
  size?: 'lg' | 'xl';
  /** Ophalen mislukte om een andere reden dan dat het er niet is. */
  fout?: ReactNode;
  /** Wat dit een stap verder brengt, links in de voet: `AfrondKnop`, of "Casus starten". */
  stap?: ReactNode;
  /** Een potlood in de titelbalk, dat een formulier opent met alles, ook de titel. Zonder formulier is er geen potlood: wat er staat wijzig je met een tik erop. */
  onBewerken?: () => void;
  /** Hoort bij de volgende stap en staat ernaast, zoals "DoD 3/4". */
  meer?: ReactNode;
  /**
   * Alles wat eraan te hangen is, achter één knop in de voet. Een onderdeel
   * zonder inhoud staat niet in het venster; hier begint het.
   */
  toevoegen?: MenuAction[];
  toevoegenBezig?: boolean;
  /** Wat zelden nodig is, achter de drie puntjes in de titelbalk. */
  acties?: MenuAction[];
  onVerwijderen?: () => void;
  /** Komt in de plaats van de hele voet, zoals tijdens het slepen van een bestand. */
  voet?: ReactNode;
  /** Een veldgroep in het venster staat open om te bewerken; terug sluit eerst die. */
  bewerkt?: boolean;
  onStopBewerken?: () => void;
  /** Wat je zelden nodig hebt, als `Eigenschap` of veld per regel. Staat onderaan, met de data erachter. */
  gegevens?: ReactNode;
  aangemaakt?: string | null;
  bijgewerkt?: string | null;
  children: ReactNode;
}

/** Mislukt het, dan heeft de melding het al gezegd. */
const stil = (uitkomst: unknown) => void Promise.resolve(uitkomst).catch(() => undefined);

/**
 * Het venster van één ding: een lead, taak, onderzoeksvraag, opdracht,
 * casus of samenwerkingsverband.
 *
 * Overal dezelfde opbouw, zodat wie er een kent ze allemaal kent:
 * 1. soort en titel;
 * 2. de kern (`Eigenschappen`): status of fase, verantwoordelijke en datum;
 * 3. de beschrijving;
 * 4. wat er gebeurd of gezegd is, met één invoerveld;
 * 5. wat eraan hangt, alleen als er iets is;
 * 6. de gegevens die je zelden nodig hebt, en wanneer het is aangemaakt.
 *
 * In de titelbalk een menu met de rest, Verwijderen onderaan, en een potlood als
 * er een formulier is met meer dan hier staat.
 * In de voet de volgende stap, en daarnaast rustiger Toevoegen. De volgorde van het midden ligt
 * bij wie dit gebruikt.
 *
 * Tekst die nog niet bewaard is (`TekstVeld`) meldt zich hier, en dan vraagt
 * sluiten eerst of het weg mag.
 */
export function DetailVenster({
  id, open, onClose, soort, titel, laden = false, onTitel, link, tags, terugNaar, onTerug = onClose, placement = 'right', kolom = false, size = 'lg', fout,
  stap, onBewerken, meer, toevoegen = [], toevoegenBezig, acties = [], onVerwijderen, voet, bewerkt = false, onStopBewerken, gegevens, aangemaakt, bijgewerkt, children,
}: DetailVensterProps) {
  const [titelVan, setTitelVan] = useState<string | null>(null);
  const [ongeslagen, setOngeslagen] = useState<ReadonlySet<string>>(new Set());
  const meld = useCallback((veld: string, open: boolean) => {
    setOngeslagen((oud) => {
      if (oud.has(veld) === open) return oud;
      const nieuw = new Set(oud);
      if (open) nieuw.add(veld);
      else nieuw.delete(veld);
      return nieuw;
    });
  }, []);
  const context = useMemo(() => ({ meld }), [meld]);

  const { copied, copy } = useCopyToClipboard();

  useEffect(() => {
    if (id && titel) rememberTitle(id, titel);
  }, [id, titel]);
  useRecent(open && !laden ? link : undefined, titel, soort, id);
  const eronder = useContext(PreviousWindowContext);
  const vorig = eronder && eronder.for === id ? eronder : null;
  const terugTekst = kort(terugNaar ?? vorig?.title, 32) ?? undefined;

  const er = !laden && titel !== undefined;
  const halfAf = ongeslagen.size > 0;
  const inMenu: MenuAction[] = [
    ...(onTitel && !onBewerken ? [{ text: 'Titel wijzigen', icon: 'pencil', onSelect: () => setTitelVan(id) }] : []),
    ...acties,
    ...(link ? [{ text: 'Kopieer link', icon: 'link', onSelect: () => void copy(window.location.origin + link) }] : []),
    ...(onVerwijderen ? [{ text: 'Verwijderen', icon: 'trash', destructive: true, onSelect: onVerwijderen }] : []),
  ];
  const inVoet = (stap || meer || toevoegen.length > 0) && (
    <nldd-container layout="wrap" gap="8" vertical-alignment="center" width="full">
      {stap}
      {meer}
      <ToevoegKnop acties={toevoegen} bezig={toevoegenBezig} rustig={!!stap} />
    </nldd-container>
  );

  return (
    <Modal
      open={open}
      onClose={vorig ? vorig.closeAll : onClose}
      form={bewerkt || halfAf}
      // Een open veldgroep weet zelf niet of er iets in staat; een tekst wel.
      dirty={halfAf || undefined}
      onLeaveForm={bewerkt && !halfAf ? onStopBewerken : undefined}
      title={laden ? 'Laden...' : titel ?? `${soort} niet gevonden`}
      size={size}
      placement={placement}
      kolom={kolom}
      showsId={id}
      entityLabel={soort}
      largeTitle
      titleTags={er ? tags : undefined}
      backLabel={terugTekst}
      onBack={terugNaar ? onTerug : vorig?.back}
      titleEditor={
        er && onTitel && titelVan !== null && titelVan === id ? (
          <TitelVeld key={id} titel={titel} zonderLabel onOpslaan={(t) => stil(onTitel(t))} onKlaar={() => setTitelVan(null)} />
        ) : undefined
      }
      toolbar={
        er && (onBewerken || inMenu.length > 0) ? (
          <>
            {copied && <nldd-icon slot="toolbar" icon="check-mark" size="20" color="success" role="img" aria-label="Link gekopieerd" />}
            {onBewerken && (
              <NlddIconButton
                slot="toolbar"
                icon="pencil"
                accessibleLabel="Bewerken"
                variant="neutral-transparent"
                size="sm"
                onClick={onBewerken}
              />
            )}
            {/* Eén ding is geen menu: dan staat de link er zelf. */}
            {inMenu.length === 1 && link && !onVerwijderen ? (
              <NlddIconButton slot="toolbar" icon="link" accessibleLabel="Kopieer link" variant="neutral-transparent" size="sm" onClick={inMenu[0].onSelect!} />
            ) : (
              <ActionMenu slot="toolbar" size="sm" accessibleLabel="Meer acties" actions={inMenu} />
            )}
          </>
        ) : undefined
      }
      footer={er ? voet ?? (inVoet || undefined) : undefined}
    >
      {laden ? (
        <LoadingSpinner padding="32" />
      ) : !er && fout ? (
        fout
      ) : !er ? (
        <EmptyState title={`${soort} niet gevonden`} description="Misschien is dit verwijderd, of mag je het niet zien." />
      ) : (
        <OngeslagenContext.Provider value={context}>
          <nldd-container gap="24">
            {children}
            {(gegevens || aangemaakt) && (
              <AfterPaint>
                <DetailSection title="Gegevens">
                  <Eigenschappen naam="Gegevens">
                    {gegevens}
                    {aangemaakt && <Eigenschap label="Aangemaakt"><Waarde>{formatDateLong(aangemaakt)}</Waarde></Eigenschap>}
                    {bijgewerkt && <Eigenschap label="Bijgewerkt"><Waarde>{formatDateLong(bijgewerkt)}</Waarde></Eigenschap>}
                  </Eigenschappen>
                </DetailSection>
              </AfterPaint>
            )}
          </nldd-container>
        </OngeslagenContext.Provider>
      )}
    </Modal>
  );
}

/**
 * Klaar, of toch niet: overal dezelfde knop op dezelfde plek. Afronden kan
 * eerst iets vragen (een checklist), maar heet daarom niet anders.
 */
export function AfrondKnop({ klaar, onAfronden, onHeropenen, bezig }: {
  klaar: boolean;
  onAfronden: () => unknown;
  onHeropenen: () => unknown;
  bezig?: boolean;
}) {
  return klaar ? (
    <NlddButton variant="secondary" startIcon="refresh" loading={bezig} onClick={() => stil(onHeropenen())} text="Heropenen" />
  ) : (
    <NlddButton variant="secondary" startIcon="check-mark" loading={bezig} onClick={() => stil(onAfronden())} text="Afronden" />
  );
}

/**
 * Eén ding om toe te voegen is een gewone knop, meer is een menu. Naast een
 * volgende stap zonder vlak: dan is te zien welke van de twee de stap is.
 */
function ToevoegKnop({ acties, bezig, rustig }: { acties: MenuAction[]; bezig?: boolean; rustig: boolean }) {
  const variant = rustig ? 'neutral-transparent' : 'secondary';
  if (acties.length === 0) return null;
  if (acties.length === 1) {
    return <NlddButton variant={variant} startIcon="plus" loading={bezig} onClick={acties[0].onSelect} text={`${acties[0].text} toevoegen`} />;
  }
  return (
    <nldd-button appearance={variant} start-icon="plus" text="Toevoegen" expandable loading={orUndef(bezig)}>
      <nldd-menu slot="popup" placement="top-start" accessible-label="Toevoegen">
        {acties.map((actie) => (
          <MenuActionItem key={actie.text} {...actie} />
        ))}
      </nldd-menu>
    </nldd-button>
  );
}
