import { useIsPhone } from '@/hooks/useMediaQuery';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { Input } from '@/components/common/Input';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { Select } from '@/components/common/Select';
import { NlddIconButton } from '@/components/nldd/NlddIconButton';
import { PersonName } from '@/components/people/PersonName';
import { usePersonDetail } from '@/contexts/PersonDetailContext';
import { useOpenDing, type Ding } from '@/hooks/useOpenDing';
import { usePermissions } from '@/hooks/usePermissions';
import { formatDateLong } from '@/utils/dates';
import { DetailSection } from './DetailSection';
import { DingLink } from './DingLink';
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
 * kolommen als er passen, op de telefoon twee. Bewust geen DetailMetadataGrid: die zet de waarde
 * in een `nldd-text`, en daarin krimpt een keuzelijst tot niets en breekt
 * tekst per woord af zodra het venster smal is (zoals in een zijpaneel).
 */
export function Eigenschappen({ children }: { children: ReactNode }) {
  const isPhone = useIsPhone();
  return (
    <nldd-collection layout="grid" item-min-width={isPhone ? '144px' : '200px'} gap="16">
      {children}
    </nldd-collection>
  );
}

/** Breedte van de kolom met labels in `Gegevens`, of null in een gewoon raster. */
const LabelBreedte = createContext<string | null>(null);

/**
 * De gegevens onderaan een detailvenster: één regel per gegeven, het label
 * rustig links en de waarde ernaast, zodat je in één lijn naar beneden leest.
 * In een raster van twee kolommen bepaalt de langste waarde de hoogte van de
 * rij, en valt er een gat naast. Dezelfde velden als in `Eigenschappen`.
 */
export function Gegevens({ children }: { children: ReactNode }) {
  const isPhone = useIsPhone();
  return (
    <LabelBreedte.Provider value={isPhone ? '120px' : '176px'}>
      <nldd-list type="form" appearance="simple" dividers="never" accessible-label="Gegevens">
        {children}
      </nldd-list>
    </LabelBreedte.Provider>
  );
}

export function Eigenschap({ label, veld, children }: {
  label: string;
  /** De waarde is een invoerveld: in `Gegevens` staat het label dan op de hoogte van de tekst daarin. */
  veld?: boolean;
  children: ReactNode;
}) {
  const labelBreedte = useContext(LabelBreedte);
  if (labelBreedte) {
    return (
      <nldd-list-item size="sm">
        <nldd-cell width={labelBreedte} vertical-alignment="top">
          <nldd-container {...(veld ? { 'padding-top': '4' } : {})}>
            <nldd-text size="sm" color="secondary"><span>{label}</span></nldd-text>
          </nldd-container>
        </nldd-cell>
        <nldd-spacer-cell size="12" />
        <nldd-cell width="full" vertical-alignment="top">{children}</nldd-cell>
      </nldd-list-item>
    );
  }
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

/**
 * Een veld dat meteen opslaat, toont na een weigering weer wat er echt staat.
 * De waarde zelf veranderde dan niet, dus tekent React hem niet vanzelf
 * opnieuw: de sleutel doet dat.
 */
function useTerugNaWeigering() {
  const [keer, setKeer] = useState(0);
  const probeer = (uitkomst: unknown) => void Promise.resolve(uitkomst).catch(() => setKeer((n) => n + 1));
  return [keer, probeer] as const;
}

/** Een keuze uit een korte lijst, zoals status, fase of prioriteit. */
export function KeuzeVeld({ label, hulp, options, value, onKies, vast, disabled, ding }: {
  label: string;
  /** Wat er gebeurt als je kiest, onder het veld. */
  hulp?: string;
  options: { value: string; label: string }[];
  value: string;
  /** Geef de belofte van het opslaan terug: bij een weigering komt de oude keuze terug. */
  onKies: (value: string) => unknown;
  vast?: boolean;
  /** Wel te wijzigen, maar nu even niet: de keuze blijft als keuze in beeld. */
  disabled?: boolean;
  /** Wat er gekozen is, als je daarheen kunt: een eenheid, een casus. */
  ding?: Ding | null;
}) {
  const [keer, probeer] = useTerugNaWeigering();
  const gekozen = options.find((o) => o.value === value)?.label ?? value;
  const keuze = (
    <Select
      key={keer}
      size="sm"
      aria-label={label}
      options={options}
      value={value}
      disabled={disabled}
      onChange={(e) => e.target.value !== value && probeer(onKies(e.target.value))}
    />
  );
  return (
    <Eigenschap label={label} veld={!vast}>
      {vast ? (
        ding ? <DingLink ding={ding} naam={gekozen} /> : <Waarde>{gekozen}</Waarde>
      ) : ding ? (
        <nldd-container layout="row" gap="4" vertical-alignment="center">
          <nldd-container grow width="0">{keuze}</nldd-container>
          <OpenKnop ding={ding} naam={gekozen} />
        </nldd-container>
      ) : (
        keuze
      )}
      {hulp && !vast && <nldd-text size="xs" color="secondary"><p>{hulp}</p></nldd-text>}
    </Eigenschap>
  );
}

/** Naast een keuze: ga naar wat er gekozen is. */
function OpenKnop({ ding, naam }: { ding: Ding; naam: string }) {
  const { hasPermission } = usePermissions();
  const { open } = useOpenDing();
  if (ding.soort === 'eenheid' && !hasPermission('org:read')) return null;
  return (
    <NlddIconButton
      icon="arrow-right"
      size="sm"
      variant="neutral-transparent"
      accessibleLabel={`Ga naar ${naam}`}
      onClick={() => open(ding)}
    />
  );
}

/** Wie het doet: kiezen, en ernaast de persoonskaart. */
export function PersoonVeld({ label = 'Verantwoordelijke', persoon, options, onKies, vast }: {
  label?: string;
  persoon?: { id: string; naam: string } | null;
  /** Met `{ value: '' }` voor niemand, zoals `useInitiatiefPersonOptions` ze geeft. */
  options: { value: string; label: string }[];
  onKies: (personId: string | null) => unknown;
  vast?: boolean;
}) {
  const { openPersonDetail } = usePersonDetail();
  const [keer, probeer] = useTerugNaWeigering();
  return (
    <Eigenschap label={label}>
      {vast ? (
        persoon ? <PersonName id={persoon.id} naam={persoon.naam} size="sm" /> : <Waarde leeg />
      ) : (
        <nldd-container layout="row" gap="4" vertical-alignment="center">
          <nldd-container grow width="0">
            <Select key={keer} size="sm" aria-label={label} options={options} value={persoon?.id ?? ''} onChange={(e) => probeer(onKies(e.target.value || null))} />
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
  onOpslaan: (datum: string | null) => unknown;
  vast?: boolean;
}) {
  const dag = datum?.split('T')[0] ?? '';
  const ref = useRef<HTMLElement>(null);
  const [fout, setFout] = useState<string>();
  const [keer, probeer] = useTerugNaWeigering();
  useNlddEvent(ref, 'change', (e) => {
    const waarde = eventValue(e);
    const mis = controleer?.(waarde);
    setFout(mis);
    if (!mis && waarde !== dag) probeer(onOpslaan(waarde || null));
  });
  return (
    <Eigenschap label={label}>
      {vast ? (
        <Waarde leeg={!dag}>{dag && formatDateLong(dag)}</Waarde>
      ) : (
        <Input key={keer} ref={ref} type="date" aria-label={label} value={dag} error={fout} />
      )}
      {teLaat && <nldd-text size="xs" color="critical" weight="bold"><p>Te laat</p></nldd-text>}
    </Eigenschap>
  );
}

/**
 * Eén regel tekst die meteen opslaat, bij Enter of als je het veld verlaat,
 * zoals de volgende actie. Een lange regel loopt door op de volgende.
 */
export function RegelVeld({ label, tekst, placeholder, onOpslaan }: {
  label: string;
  tekst: string;
  placeholder?: string;
  onOpslaan: (tekst: string | null) => unknown;
}) {
  const ref = useRef<HTMLElement>(null);
  const [concept, setConcept] = useState({ van: tekst, tekst });
  if (concept.van !== tekst) setConcept({ van: tekst, tekst });
  const [keer, probeer] = useTerugNaWeigering();
  // Wat al onderweg is naar de server, telt niet meer als niet opgeslagen.
  const [onderweg, setOnderweg] = useState<string | null>(null);
  useOngeslagen(concept.tekst.trim() !== tekst && concept.tekst !== onderweg);

  const bewaar = () => {
    const nieuw = concept.tekst.trim();
    if (nieuw === tekst || concept.tekst === onderweg) return;
    setOnderweg(concept.tekst);
    probeer(Promise.resolve(onOpslaan(nieuw || null)).finally(() => setOnderweg(null)));
  };
  useNlddEvent(ref, 'input', (e) => setConcept({ van: concept.van, tekst: eventValue(e).replace(/\n/g, ' ') }));
  useNlddEvent(ref, 'change', bewaar);

  return (
    <Eigenschap label={label}>
      <nldd-multi-line-text-field
        key={keer}
        ref={ref}
        size="sm"
        rows={1}
        width="full"
        value={concept.tekst}
        placeholder={placeholder}
        accessible-label={label}
        enter-key="done"
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          bewaar();
        }}
      />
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
 * Een lange tekst (een beschrijving, een toelichting). Staat er iets, dan is
 * het gewone tekst met Bewerken erbij: lezen doe je vaker dan wijzigen, en een
 * kader om elke tekst trekt alle aandacht. Is hij leeg, dan is het meteen een
 * veld. Leeg opslaan bewaart null.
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
  // Geweigerd: de tekst was al als opgeslagen in beeld en het venster zet straks
  // de oude terug. Zodra die er weer staat, komt wat iemand typte terug.
  const [geweigerd, setGeweigerd] = useState<{ van: string; tekst: string } | null>(null);
  if (geweigerd && geweigerd.van === opgeslagen) {
    setGeweigerd(null);
    // Niet over iets heen wat iemand intussen typte.
    if (concept.tekst === concept.van) setConcept(geweigerd);
  }
  const gewijzigd = concept.tekst !== concept.van;
  const [bewerkt, setBewerkt] = useState(false);
  const veld = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!bewerkt) return;
    // De editor komt een tel na het veld; dan meteen typen.
    const wacht = setTimeout(() => veld.current?.querySelector<HTMLElement>('nldd-rich-text-editor')?.focus(), 100);
    return () => clearTimeout(wacht);
  }, [bewerkt]);
  useOngeslagen(gewijzigd && !vast);

  if (vast) {
    if (!opgeslagen) return null;
    return (
      <DetailSection title={label}>
        <RichTextDisplay content={opgeslagen} />
      </DetailSection>
    );
  }

  if (opgeslagen && !bewerkt && !gewijzigd) {
    return (
      <DetailSection
        title={label}
        action={<NlddButton variant="neutral-transparent" size="sm" onClick={() => setBewerkt(true)} text="Bewerken" accessibleLabel={`${label} bewerken`} />}
      >
        <RichTextDisplay content={opgeslagen} />
      </DetailSection>
    );
  }

  const klaar = () => {
    setConcept({ van: concept.van, tekst: concept.van });
    setBewerkt(false);
  };
  const bewaar = () =>
    onOpslaan(richTextToPlain(concept.tekst).trim() ? concept.tekst : null)
      .then(() => setBewerkt(false))
      .catch(() => setGeweigerd(concept));

  return (
    <nldd-container ref={veld} gap="8">
      <RichTextFormField
        hideOptional
        label={label}
        value={concept.tekst}
        onChange={(tekst) => setConcept({ van: concept.van, tekst })}
        rows={opgeslagen ? 4 : 2}
        placeholder={placeholder}
      />
      {(gewijzigd || bewerkt) && (
        <nldd-container layout="row" gap="8" horizontal-alignment="right">
          <NlddButton variant="neutral-transparent" size="sm" onClick={klaar} text="Annuleer" />
          <NlddButton size="sm" loading={bezig} onClick={() => (gewijzigd ? void bewaar() : klaar())} text="Bewaar" />
        </nldd-container>
      )}
    </nldd-container>
  );
}
