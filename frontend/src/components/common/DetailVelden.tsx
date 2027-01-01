import { useEffect, useRef, useState, type ReactNode } from 'react';

import { Input } from '@/components/common/Input';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { Select } from '@/components/common/Select';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { PersonName } from '@/components/people/PersonName';
import { usePersonDetail } from '@/contexts/PersonDetailContext';
import { formatDateLong } from '@/utils/dates';
import { DetailSection } from './DetailSection';
import { useOngeslagen } from './ongeslagen';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { NlddButton } from '@/components/nldd/NlddButton';
import { eventValue, useNlddEvent } from '@/components/nldd/events';
import { richTextToPlain } from '@/utils/richtext';

/*
 * Bouwstenen voor een `DetailVenster`: eigenschappen als raster, met velden die
 * meteen opslaan, een titel via het potloodje en een lange tekst met Bewaar.
 * Zonder recht om te wijzigen (`vast`) toont elk veld alleen zijn waarde.
 */

/**
 * De eigenschappen in een detailvenster als raster: label boven de waarde, zoveel
 * kolommen als er passen. Bewust geen DetailMetadataGrid: die zet de waarde
 * in een `nldd-text`, en daarin krimpt een keuzelijst tot niets en breekt
 * tekst per woord af zodra het venster smal is (zoals in een zijpaneel).
 */
export function Eigenschappen({ children }: { children: ReactNode }) {
  return (
    <nldd-collection layout="grid" item-min-width="176px" gap="16">
      {children}
    </nldd-collection>
  );
}

export function Eigenschap({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nldd-container gap="4">
      <nldd-text size="xs" weight="medium" color="secondary"><p>{label}</p></nldd-text>
      {children}
    </nldd-container>
  );
}

/** Platte waarde in een eigenschap; `leeg` als er niets is. */
export function Waarde({ children, leeg }: { children?: ReactNode; leeg?: boolean }) {
  return leeg ? (
    <nldd-text size="sm" color="secondary"><p>Geen</p></nldd-text>
  ) : (
    <nldd-text size="sm"><span>{children}</span></nldd-text>
  );
}

/** Een keuze uit een korte lijst, zoals status, fase of prioriteit. */
export function KeuzeVeld({ label, options, value, onKies, vast, disabled }: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onKies: (value: string) => void;
  vast?: boolean;
  /** Wel te wijzigen, maar nu even niet: de keuze blijft als keuze in beeld. */
  disabled?: boolean;
}) {
  return (
    <Eigenschap label={label}>
      {vast ? (
        <Waarde>{options.find((o) => o.value === value)?.label ?? value}</Waarde>
      ) : (
        <Select
          size="sm"
          aria-label={label}
          options={options}
          value={value}
          disabled={disabled}
          onChange={(e) => e.target.value !== value && onKies(e.target.value)}
        />
      )}
    </Eigenschap>
  );
}

/** Wie het doet: kiezen, en ernaast de persoonskaart. */
export function PersoonVeld({ label = 'Verantwoordelijke', persoon, options, onKies, vast }: {
  label?: string;
  persoon?: { id: string; naam: string } | null;
  /** Met `{ value: '' }` voor niemand, zoals `useInitiatiefPersonOptions` ze geeft. */
  options: { value: string; label: string }[];
  onKies: (personId: string | null) => void;
  vast?: boolean;
}) {
  const { openPersonDetail } = usePersonDetail();
  return (
    <Eigenschap label={label}>
      {vast ? (
        persoon ? <PersonName id={persoon.id} naam={persoon.naam} size="sm" /> : <Waarde leeg />
      ) : (
        <nldd-container layout="row" gap="4" vertical-alignment="center">
          <nldd-container grow width="0">
            <Select size="sm" aria-label={label} options={options} value={persoon?.id ?? ''} onChange={(e) => onKies(e.target.value || null)} />
          </nldd-container>
          {persoon && (
            <NlddIconButton
              icon="person"
              size="sm"
              variant="neutral-transparent"
              accessibleLabel={`Bekijk ${persoon.naam}`}
              onClick={() => openPersonDetail(persoon.id)}
            />
          )}
        </nldd-container>
      )}
    </Eigenschap>
  );
}

/** Een datum; slaat op zodra er een hele datum staat of het veld leeg is. */
export function DatumVeld({ label, datum, teLaat, controleer, onOpslaan, vast }: {
  label: string;
  datum: string | null | undefined;
  teLaat?: boolean;
  /** Wat er mis is met een datum; dan blijft hij staan en wordt hij niet opgeslagen. */
  controleer?: (datum: string) => string | undefined;
  onOpslaan: (datum: string | null) => void;
  vast?: boolean;
}) {
  const dag = datum?.split('T')[0] ?? '';
  const ref = useRef<HTMLElement>(null);
  const [fout, setFout] = useState<string>();
  useNlddEvent(ref, 'change', (e) => {
    const waarde = eventValue(e);
    const mis = controleer?.(waarde);
    setFout(mis);
    if (!mis && waarde !== dag) onOpslaan(waarde || null);
  });
  return (
    <Eigenschap label={label}>
      {vast ? (
        <Waarde leeg={!dag}>{dag && formatDateLong(dag)}</Waarde>
      ) : (
        <Input ref={ref} type="date" aria-label={label} value={dag} error={fout} />
      )}
      {teLaat && <nldd-text size="xs" color="critical" weight="bold"><p>Te laat</p></nldd-text>}
    </Eigenschap>
  );
}

/**
 * De titel, direct te bewerken: opslaan bij Enter of als je het veld verlaat.
 * Leeg maken mag niet; dan komt de oude titel terug.
 */
export function TitelVeld({
  titel,
  onOpslaan,
  onKlaar,
  zonderLabel = false,
}: {
  titel: string;
  onOpslaan: (titel: string) => void;
  /** Na opslaan, verlaten of Escape: het veld mag weer dicht. */
  onKlaar: () => void;
  /** In de kop staat het veld op de plek van de titel: daar is geen label nodig. */
  zonderLabel?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  // Het veld gaat open via het potloodje; dan meteen typen. Het tekstveld
  // geeft focus door aan zijn eigen invoer, maar pas als het getekend is:
  // eerst wachten op `updateComplete`, dan een frame. Zonder dat bleef de
  // focus in het paneel, en sloot Escape het hele paneel.
  useEffect(() => {
    const el = ref.current as (HTMLElement & { updateComplete?: Promise<unknown> }) | null;
    if (!el) return;
    let weg = false;
    void (el.updateComplete ?? Promise.resolve()).then(() =>
      requestAnimationFrame(() => {
        if (!weg) el.focus();
      }),
    );
    return () => {
      weg = true;
    };
  }, []);
  // De tekst in het veld, met de titel waar hij van uitging: komt er een
  // nieuwe titel van de server, dan begint het veld daar opnieuw.
  const [concept, setConcept] = useState({ van: titel, tekst: titel });
  if (concept.van !== titel) setConcept({ van: titel, tekst: titel });
  // Enter en daarna het verlaten van het veld melden allebei; één keer opslaan.
  const laatst = useRef(titel);

  const bewaar = () => {
    const t = concept.tekst.trim();
    if (t && t !== titel && t !== laatst.current) {
      laatst.current = t;
      onOpslaan(t);
    }
    // Leeg of ongewijzigd: de titel blijft wat hij was.
    onKlaar();
  };
  useNlddEvent(ref, 'change', bewaar);

  return (
    <Input
      ref={ref}
      {...(zonderLabel ? { 'aria-label': 'Titel' } : { label: 'Titel' })}
      value={concept.tekst}
      onChange={(e) => setConcept({ van: concept.van, tekst: e.target.value })}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          bewaar();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onKlaar();
        }
      }}
      required
    />
  );
}

/**
 * Een lange tekst (een beschrijving, een toelichting), altijd een editor.
 * Bewaar en Annuleer verschijnen pas als er iets veranderd is; de editor
 * meldt alleen wat je typt. Leeg opslaan bewaart null.
 */
export function TekstVeld({
  label,
  placeholder,
  tekst: opgeslagen,
  bezig,
  onOpslaan,
  vast = false,
}: {
  label: string;
  placeholder: string;
  tekst: string;
  bezig: boolean;
  /** Mislukt het, dan is de melding al getoond en blijft de tekst staan. */
  onOpslaan: (tekst: string | null) => Promise<unknown>;
  /** Alleen lezen; een lege tekst is er dan niet. */
  vast?: boolean;
}) {
  const [concept, setConcept] = useState({ van: opgeslagen, tekst: opgeslagen });
  if (concept.van !== opgeslagen) setConcept({ van: opgeslagen, tekst: opgeslagen });
  const gewijzigd = concept.tekst !== concept.van;
  useOngeslagen(gewijzigd && !vast);

  if (vast) {
    if (!opgeslagen) return null;
    return (
      <DetailSection title={label}>
        <RichTextDisplay content={opgeslagen} />
      </DetailSection>
    );
  }

  return (
    <nldd-container gap="8">
      <RichTextFormField
        hideOptional
        label={label}
        value={concept.tekst}
        onChange={(tekst) => setConcept({ van: concept.van, tekst })}
        rows={4}
        placeholder={placeholder}
      />
      {gewijzigd && (
        <nldd-container layout="row" gap="8" horizontal-alignment="right">
          <NlddButton variant="neutral-transparent" size="sm" onClick={() => setConcept({ van: concept.van, tekst: concept.van })} text="Annuleer" />
          <NlddButton
            size="sm"
            loading={bezig}
            onClick={() => void onOpslaan(richTextToPlain(concept.tekst).trim() ? concept.tekst : null).catch(() => undefined)}
            text="Bewaar"
          />
        </nldd-container>
      )}
    </nldd-container>
  );
}
