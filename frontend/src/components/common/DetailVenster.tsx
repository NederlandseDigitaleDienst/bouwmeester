import { useCallback, useMemo, useState, type ReactNode } from 'react';

import { NlddButton } from '@/components/nldd/NlddButton';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard';
import { formatDateLong } from '@/utils/dates';
import { DetailModalFooter } from './DetailModalFooter';
import { TitelVeld } from './DetailVelden';
import { EmptyState } from './EmptyState';
import { LoadingSpinner } from './LoadingSpinner';
import { Modal } from './Modal';
import { OngeslagenContext } from './ongeslagen';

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
  /** Het potlood in de titelbalk wijzigt de titel. Weglaten als deze persoon dat niet mag, of als er `onBewerken` is. */
  onTitel?: (titel: string) => unknown;
  /** Het adres dat dit venster opent, vanaf `/`; zet *Kopieer link* in de titelbalk. */
  link?: string;
  /** Alleen wat bijzonder is, zoals "Koelkast"; de status zelf is het eerste veld. */
  tags?: ReactNode;
  terugNaar?: string | null;
  placement?: 'left' | 'right';
  /** Wat dit een stap verder brengt, links in de voet: `AfrondKnop`, of "Casus starten". */
  stap?: ReactNode;
  /** Het potlood in de titelbalk opent dan een formulier, met daarin ook de titel. Eén potlood per venster. */
  onBewerken?: () => void;
  /** Andere handelingen, achter de volgende stap. */
  meer?: ReactNode;
  onVerwijderen?: () => void;
  /** Komt in de plaats van de hele voet, zoals tijdens het slepen van een bestand. */
  voet?: ReactNode;
  /** Een veldgroep in het venster staat open om te bewerken; terug sluit eerst die. */
  bewerkt?: boolean;
  onStopBewerken?: () => void;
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
 * soort en titel; een raster dat begint met status of fase, verantwoordelijke
 * en datum; de beschrijving; wat bij deze soort hoort; gekoppelde nodes,
 * taken, mensen, bijlagen en het gesprek; en onderaan wanneer het is
 * aangemaakt. In de titelbalk het potlood; in de voet links de volgende stap,
 * rechts Verwijderen. De volgorde van het midden ligt bij wie dit gebruikt.
 *
 * Tekst die nog niet bewaard is (`TekstVeld`) meldt zich hier, en dan vraagt
 * sluiten eerst of het weg mag.
 */
export function DetailVenster({
  id, open, onClose, soort, titel, laden = false, onTitel, link, tags, terugNaar, placement = 'right',
  stap, onBewerken, meer, onVerwijderen, voet, bewerkt = false, onStopBewerken, aangemaakt, bijgewerkt, children,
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

  const er = !laden && titel !== undefined;
  const halfAf = ongeslagen.size > 0;
  const acties = (stap || meer) && (
    <>
      {stap}
      {meer}
    </>
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      form={bewerkt || halfAf}
      // Een open veldgroep weet zelf niet of er iets in staat; een tekst wel.
      dirty={halfAf || undefined}
      onLeaveForm={bewerkt && !halfAf ? onStopBewerken : undefined}
      title={laden ? 'Laden...' : titel ?? `${soort} niet gevonden`}
      size="lg"
      placement={placement}
      entityLabel={soort}
      largeTitle
      titleTags={er ? tags : undefined}
      backLabel={terugNaar ?? undefined}
      onBack={terugNaar ? onClose : undefined}
      titleEditor={
        er && onTitel && titelVan !== null && titelVan === id ? (
          <TitelVeld key={id} titel={titel} zonderLabel onOpslaan={(t) => stil(onTitel(t))} onKlaar={() => setTitelVan(null)} />
        ) : undefined
      }
      toolbar={
        er && (onBewerken || onTitel || link) ? (
          <>
            {link && (
              <NlddIconButton
                slot="toolbar"
                icon={copied ? 'check-mark' : 'link'}
                accessibleLabel={copied ? 'Link gekopieerd' : 'Kopieer link'}
                variant="neutral-transparent"
                size="sm"
                onClick={() => void copy(window.location.origin + link)}
              />
            )}
            {(onBewerken || onTitel) && (
              <NlddIconButton
                slot="toolbar"
                icon="pencil"
                accessibleLabel={onBewerken ? 'Bewerken' : 'Titel bewerken'}
                variant="neutral-transparent"
                size="sm"
                onClick={onBewerken ?? (() => setTitelVan(id))}
              />
            )}
          </>
        ) : undefined
      }
      footer={er ? voet ?? ((acties || onVerwijderen) ? <DetailModalFooter actions={acties} onDelete={onVerwijderen} /> : undefined) : undefined}
    >
      {laden ? (
        <LoadingSpinner padding="32" />
      ) : !er ? (
        <EmptyState title={`${soort} niet gevonden`} description="Misschien is dit verwijderd, of mag je het niet zien." />
      ) : (
        <OngeslagenContext.Provider value={context}>
          <nldd-container gap="24">
            {children}
            {aangemaakt && (
              <nldd-text size="xs" color="secondary">
                <p>
                  Aangemaakt {formatDateLong(aangemaakt)}
                  {bijgewerkt ? `, laatst bijgewerkt ${formatDateLong(bijgewerkt)}` : ''}
                </p>
              </nldd-text>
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
