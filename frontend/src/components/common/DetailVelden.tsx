import { useIsPhone } from '@/hooks/useMediaQuery';
import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

import { Input } from '@/components/common/Input';
import { RichTextDisplay } from '@/components/common/RichTextDisplay';
import { MenuActionItem } from '@/components/nldd/ActionMenu';
import { useOpenDing, type Ding } from '@/hooks/useOpenDing';
import { useOptionsOnTouch } from '@/hooks/useOptionsOnTouch';
import { treffers } from '@/utils/treffers';
import { usePermissions } from '@/hooks/usePermissions';
import { formatDateLong } from '@/utils/dates';
import { DetailSection } from './DetailSection';
import { DingLink } from './DingLink';
import { useOngeslagen } from './ongeslagen';
import { RichTextFormField } from '@/components/common/RichTextFormField';
import { NlddButton } from '@/components/nldd/NlddButton';
import { eventValue, orUndef, useNlddEvent } from '@/components/nldd/events';
import { richTextToPlain } from '@/utils/richtext';
import { kort } from '@/utils/tekst';

/*
 * Bouwstenen voor een `DetailVenster`: eigenschappen als raster, met velden die
 * meteen opslaan, een titel via het potloodje en een lange tekst met Bewaar.
 * Zonder recht om te wijzigen (`vast`) toont elk veld alleen zijn waarde.
 */

/**
 * De eigenschappen in een detailvenster: één regel per gegeven, het label
 * rustig links en de waarde ernaast. Zo lees je in één lijn naar beneden, en
 * bepaalt een lange waarde niet hoe hoog de rest wordt. Bovenaan staat de kern,
 * onderaan (`gegevens` van `DetailVenster`) wat je zelden nodig hebt.
 */
export function Eigenschappen({ children, naam = 'Eigenschappen' }: { children: ReactNode; naam?: string }) {
  return (
    <nldd-list type="form" appearance="simple" dividers="never" accessible-label={naam}>
      {children}
    </nldd-list>
  );
}

export function Eigenschap({ label, veld, children }: {
  label: string;
  /** De waarde is een invoerveld: het label staat dan op de hoogte van de tekst daarin. */
  veld?: boolean;
  children: ReactNode;
}) {
  const breedte = useIsPhone() ? '120px' : '176px';
  return (
    <nldd-list-item size="sm">
      <nldd-cell width={breedte} vertical-alignment="top">
        <nldd-container {...(veld ? { 'padding-top': '4' } : {})}>
          <nldd-text size="sm" color="secondary"><span>{label}</span></nldd-text>
        </nldd-container>
      </nldd-cell>
      <nldd-spacer-cell size="12" />
      <nldd-cell width="full" vertical-alignment="top">{children}</nldd-cell>
    </nldd-list-item>
  );
}

/** Platte waarde in een eigenschap; `leeg` als er niets is. */
export function Waarde({ children, leeg, stil }: { children?: ReactNode; leeg?: boolean; stil?: boolean }) {
  return leeg ? (
    <nldd-text size="sm" color="secondary"><p>Geen</p></nldd-text>
  ) : (
    <nldd-text size="sm" {...(stil ? { color: 'secondary' } : {})}><span>{children}</span></nldd-text>
  );
}

/**
 * Een waarde die je leest als tekst en met een tik wijzigt. Een kader om elk
 * veld maakt van een venster een formulier, terwijl je meestal komt lezen.
 */
function WaardeKnop({ label, tekst, leeg, icoon, onClick, knop, children }: {
  label: string;
  tekst: string;
  /** Er is niets ingevuld; `tekst` zegt dat dan. */
  leeg?: boolean;
  /** Zonder icoon klapt er iets uit. */
  icoon?: string;
  onClick?: () => void;
  knop?: RefObject<HTMLElement | null>;
  /** Wat er uitklapt, met `slot="popup"`. */
  children?: ReactNode;
}) {
  const eigen = useRef<HTMLElement>(null);
  const ref = knop ?? eigen;
  useNlddEvent(ref, 'click', onClick);
  return (
    <nldd-text size="sm">
      <span>
        <nldd-button
          ref={ref}
          size="inherit"
          appearance="neutral-transparent"
          {...(leeg ? {} : { text: tekst })}
          accessible-label={`${tekst}, ${label} wijzigen`}
          {...(icoon ? { 'end-icon': icoon } : { expandable: true })}
        >
          {leeg && <nldd-text slot="text" size="sm" color="secondary"><span>{tekst}</span></nldd-text>}
          {children}
        </nldd-button>
      </span>
    </nldd-text>
  );
}

/** Vanaf zoveel keuzes staat er een zoekveld boven. */
const ZOEKEN_VANAF = 12;
/** Meer keuzes dan dit leest niemand: dan is zoeken sneller. */
const HOOGSTENS = 50;

interface KeuzeVeldProps {
  label: string;
  /** Wat er gebeurt als je kiest, onder het veld. */
  hulp?: string;
  options: { value: string; label: string; aliases?: string | null }[];
  value: string;
  /** Wat er staat zolang er niets gekozen is en `options` daar zelf geen woord voor heeft. */
  leeg?: string;
  /** Hoe de huidige waarde heet als die (nog) niet tussen `options` staat. */
  huidige?: string;
  /** Geef de belofte van het opslaan terug; een weigering is dan al gemeld. */
  onKies: (value: string) => unknown;
  /** Wat iemand typt en nog niet bestaat, mag erbij. */
  onNieuw?: (tekst: string) => unknown;
  vast?: boolean;
  /** Wel te wijzigen, maar nu even niet. */
  disabled?: boolean;
  /** Wat er gekozen is, als je daarheen kunt: een persoon, een casus. Staat bovenaan de keuzes. */
  ding?: Ding | null;
}

/** Een keuze uit een lijst, zoals status, fase of prioriteit. Met een tik op de waarde open. */
export function KeuzeVeld({ vast, disabled, ...veld }: KeuzeVeldProps) {
  const { label, options, value, leeg = 'Geen', huidige = '…', ding } = veld;
  const gekozen = options.find((o) => o.value === value)?.label ?? (value ? huidige : leeg);
  if (!vast && !disabled) return <Keuze {...veld} gekozen={gekozen} />;
  return (
    <Eigenschap label={label}>
      {ding ? <DingLink ding={ding} naam={gekozen} /> : <Waarde stil={!value}>{gekozen}</Waarde>}
    </Eigenschap>
  );
}

/** Apart, zodat het menu pas begint te luisteren als de knop er ook staat. */
function Keuze({ label, hulp, options, value, gekozen, onKies, onNieuw, ding }: KeuzeVeldProps & { gekozen: string }) {
  const knop = useRef<HTMLElement>(null);
  const menu = useRef<HTMLElement>(null);
  const zoekveld = useRef<HTMLElement>(null);
  const [zoek, setZoek] = useState('');
  // Elke keuze is een element, en de meeste velden raakt niemand aan.
  const wacht = useOptionsOnTouch(knop, Infinity);
  useNlddEvent(menu, 'toggle', (e) => (e as ToggleEvent).newState === 'closed' && setZoek(''));
  useNlddEvent(zoekveld, 'input', (e) => setZoek(eventValue(e)));
  // Een letter is in het menu een sprong naar de keuze die zo begint, en haalde
  // de focus uit het zoekveld.
  useNlddEvent(zoekveld, 'keydown', (e) => (e as KeyboardEvent).key.length === 1 && e.stopPropagation());

  const zoekbaar = options.length > ZOEKEN_VANAF || !!onNieuw;
  const term = zoek.trim().toLowerCase();
  // Vooraan wat gekozen is, met de weg daarheen: het menu schuift naar de keuze
  // toe, en zo blijft het zoekveld erboven in beeld.
  const keuzes = ding || zoekbaar ? [...options.filter((o) => o.value === value), ...options.filter((o) => o.value !== value)] : options;
  const gevonden = treffers(keuzes, zoek, (o) => ({ naam: o.label, aliases: o.aliases }));
  const getoond = gevonden.slice(0, HOOGSTENS);
  const nieuw = onNieuw && term && !options.some((o) => o.label.toLowerCase() === term) ? zoek.trim() : null;
  const kies = (uitkomst: unknown) => {
    setZoek('');
    void Promise.resolve(uitkomst).catch(() => undefined);
  };

  return (
    <Eigenschap label={label}>
      <WaardeKnop knop={knop} label={label} tekst={gekozen} leeg={!value}>
        <nldd-menu ref={menu} slot="popup" accessible-label={label} max-items={8} empty-text="Niets gevonden">
          {!wacht && zoekbaar && (
            <nldd-container slot="header" padding="8">
              <nldd-search-field ref={zoekveld} size="sm" width="full" value={zoek} accessible-label={`Zoek bij ${label}`} placeholder={onNieuw ? 'Zoek of typ iets nieuws' : 'Zoek'} />
            </nldd-container>
          )}
          {!wacht && getoond.map((o) => (
            <Fragment key={o.value}>
              <Optie tekst={o.label} gekozen={o.value === value} onKies={() => o.value !== value && kies(onKies(o.value))} />
              {ding && o.value === value && <BekijkKeuze ding={ding} naam={gekozen} />}
            </Fragment>
          ))}
          {!wacht && nieuw && <MenuActionItem text={`Voeg "${nieuw}" toe`} icon="plus" onSelect={() => kies(onNieuw!(nieuw))} />}
          {!wacht && gevonden.length > HOOGSTENS && <nldd-menu-item disabled text={`Nog ${gevonden.length - HOOGSTENS}, zoek om ze te vinden`} />}
        </nldd-menu>
      </WaardeKnop>
      {hulp && <nldd-text size="xs" color="secondary"><p>{hulp}</p></nldd-text>}
    </Eigenschap>
  );
}

function Optie({ tekst, gekozen, onKies }: { tekst: string; gekozen: boolean; onKies: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'select', onKies);
  return <nldd-menu-item ref={ref} type="radio" text={tekst} selected={orUndef(gekozen)} />;
}

/** De weg naar wat er gekozen is, onder die keuze. */
function BekijkKeuze({ ding, naam }: { ding: Ding; naam: string }) {
  const { hasPermission } = usePermissions();
  const { open } = useOpenDing();
  if (ding.soort === 'eenheid' && !hasPermission('org:read')) return null;
  return (
    <>
      <MenuActionItem text={`Bekijk ${kort(naam, 40)}`} icon="arrow-right" onSelect={() => open(ding)} />
      <nldd-menu-divider />
    </>
  );
}

/** Wie het doet: kiezen, en daarboven de persoonskaart. */
export function PersoonVeld({ label = 'Verantwoordelijke', persoon, options, onKies, vast }: {
  label?: string;
  persoon?: { id: string; naam: string } | null;
  /** Met `{ value: '' }` voor niemand, zoals `useInitiatiefPersonOptions` ze geeft. */
  options: { value: string; label: string }[];
  onKies: (personId: string | null) => unknown;
  vast?: boolean;
}) {
  // Wie het nu is, staat er ook als die niet meer te kiezen is.
  const metHuidige = persoon && !options.some((o) => o.value === persoon.id) ? [{ value: persoon.id, label: persoon.naam }, ...options] : options;
  return (
    <KeuzeVeld
      label={label}
      options={metHuidige}
      value={persoon?.id ?? ''}
      leeg={vast ? 'Geen' : 'Niemand'}
      vast={vast}
      ding={persoon ? { soort: 'persoon', id: persoon.id } : null}
      onKies={(id) => onKies(id || null)}
    />
  );
}

/** Een datum: een tik opent de kalender, en wie liever typt doet dat daarboven. */
export function DatumVeld({ label, datum, teLaat, controleer, onOpslaan, vast }: {
  label: string;
  datum: string | null | undefined;
  teLaat?: boolean;
  /** Wat er mis is met een datum; dan blijft de kalender open en wordt hij niet opgeslagen. */
  controleer?: (datum: string) => string | undefined;
  onOpslaan: (datum: string | null) => unknown;
  vast?: boolean;
}) {
  const dag = datum?.split('T')[0] ?? '';
  const paneel = useRef<HTMLElement & { hide?: () => void }>(null);
  const [open, setOpen] = useState(false);
  useNlddEvent(paneel, 'open', () => setOpen(true));
  useNlddEvent(paneel, 'close', () => setOpen(false));
  const bewaar = (nieuw: string | null) => {
    if (nieuw !== (dag || null)) void Promise.resolve(onOpslaan(nieuw)).catch(() => undefined);
    paneel.current?.hide?.();
  };
  return (
    <Eigenschap label={label}>
      {vast ? (
        <Waarde leeg={!dag}>{dag && formatDateLong(dag)}</Waarde>
      ) : (
        <WaardeKnop label={label} tekst={dag ? formatDateLong(dag) : 'Geen datum'} leeg={!dag}>
          <nldd-popover ref={paneel} slot="popup" accessible-label={label}>
            {open && <DatumKiezer label={label} dag={dag} controleer={controleer} onKies={bewaar} />}
          </nldd-popover>
        </WaardeKnop>
      )}
      {teLaat && <nldd-text size="xs" color="critical" weight="bold"><p>Te laat</p></nldd-text>}
    </Eigenschap>
  );
}

function DatumKiezer({ label, dag, controleer, onKies }: {
  label: string;
  dag: string;
  controleer?: (datum: string) => string | undefined;
  onKies: (datum: string | null) => void;
}) {
  const veld = useRef<HTMLElement>(null);
  const kalender = useRef<HTMLElement>(null);
  const [fout, setFout] = useState<string>();
  const kies = (e: Event) => {
    const nieuw = eventValue(e);
    if (!nieuw || nieuw === dag) return;
    const mis = controleer?.(nieuw);
    setFout(mis);
    if (!mis) onKies(nieuw);
  };
  useNlddEvent(veld, 'change', kies);
  useNlddEvent(kalender, 'change', kies);
  return (
    <nldd-container padding="16" gap="12">
      <nldd-container layout="row" gap="8" vertical-alignment="center">
        <nldd-container grow width="0">
          <nldd-date-field ref={veld} size="sm" width="full" no-picker value={dag} accessible-label={`${label}, typ dag, maand en jaar`} invalid={orUndef(!!fout)} />
        </nldd-container>
        {dag && <NlddButton variant="neutral-transparent" size="sm" startIcon="close" text="Wis datum" onClick={() => onKies(null)} />}
      </nldd-container>
      {fout && <nldd-text size="sm" color="critical"><p role="alert">{fout}</p></nldd-text>}
      <nldd-date-picker ref={kalender} width="full" value={dag} accessible-label={label} />
    </nldd-container>
  );
}

/**
 * Eén regel tekst, zoals de volgende actie. Een tik maakt er een veld van, dat
 * opslaat bij Enter of als je het verlaat; Escape laat staan wat er stond.
 */
export function RegelVeld({ label, tekst, placeholder, onOpslaan }: {
  label: string;
  tekst: string;
  /** Wat er staat zolang er niets is ingevuld. */
  placeholder: string;
  onOpslaan: (tekst: string | null) => unknown;
}) {
  // Wat iemand typt; null zolang het gewone tekst is.
  const [concept, setConcept] = useState<string | null>(null);
  if (concept === null) {
    return (
      <Eigenschap label={label}>
        <WaardeKnop label={label} tekst={tekst || placeholder} leeg={!tekst} icoon="pencil" onClick={() => setConcept(tekst)} />
      </Eigenschap>
    );
  }
  return <RegelInvoer label={label} tekst={tekst} placeholder={placeholder} concept={concept} setConcept={setConcept} onOpslaan={onOpslaan} />;
}

function RegelInvoer({ label, tekst, placeholder, concept, setConcept, onOpslaan }: {
  label: string;
  tekst: string;
  placeholder: string;
  concept: string;
  setConcept: (tekst: string | null) => void;
  onOpslaan: (tekst: string | null) => unknown;
}) {
  const ref = useRef<HTMLElement>(null);
  useFocusBijOpenen(ref);
  useOngeslagen(concept.trim() !== tekst);
  // Enter en daarna het verlaten van het veld melden allebei; één keer opslaan.
  const klaar = useRef(false);
  const bewaar = () => {
    if (klaar.current) return;
    klaar.current = true;
    const nieuw = concept.trim();
    setConcept(null);
    // Geweigerd: wat iemand typte, komt terug.
    if (nieuw !== tekst) void Promise.resolve(onOpslaan(nieuw || null)).catch(() => setConcept(nieuw));
  };
  useNlddEvent(ref, 'input', (e) => setConcept(eventValue(e).replace(/\n/g, ' ')));
  useNlddEvent(ref, 'focusout', bewaar);
  return (
    <Eigenschap label={label} veld>
      <nldd-multi-line-text-field
        ref={ref}
        size="sm"
        rows={1}
        width="full"
        value={concept}
        placeholder={placeholder}
        accessible-label={label}
        enter-key="done"
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            bewaar();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            klaar.current = true;
            setConcept(null);
          }
        }}
      />
    </Eigenschap>
  );
}

/**
 * Meteen typen in een veld dat net opengaat. Het veld geeft focus door aan zijn
 * eigen invoer, maar pas als het getekend is: eerst wachten op
 * `updateComplete`, dan een frame. Zonder dat bleef de focus in het paneel, en
 * sloot Escape het hele paneel.
 */
function useFocusBijOpenen(ref: RefObject<HTMLElement | null>) {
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
  }, [ref]);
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
  useFocusBijOpenen(ref);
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
 * kader om elke tekst trekt alle aandacht. Is hij leeg, dan staat er alleen een
 * knop om hem toe te voegen. Leeg opslaan bewaart null.
 */
export function TekstVeld({
  label,
  toevoegen = `${label} toevoegen`,
  placeholder,
  tekst: opgeslagen,
  bezig,
  onOpslaan,
  vast = false,
}: {
  label: string;
  /** Wat er op de knop staat zolang de tekst leeg is. */
  toevoegen?: string;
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

  // Een leeg tekstvak vraagt meer aandacht dan alles wat er wel staat.
  if (!opgeslagen && !bewerkt && !gewijzigd) {
    return (
      <nldd-text size="sm">
        <span>
          <ToevoegRegel text={toevoegen} onClick={() => setBewerkt(true)} />
        </span>
      </nldd-text>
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
        rows={4}
        placeholder={placeholder}
      />
      <nldd-container layout="row" gap="8" horizontal-alignment="right">
        <NlddButton variant="neutral-transparent" size="sm" onClick={klaar} text="Annuleer" />
        <NlddButton size="sm" loading={bezig} onClick={() => (gewijzigd ? void bewaar() : klaar())} text="Bewaar" />
      </nldd-container>
    </nldd-container>
  );
}

function ToevoegRegel({ text, onClick }: { text: string; onClick: () => void }) {
  const ref = useRef<HTMLElement>(null);
  useNlddEvent(ref, 'click', onClick);
  return <nldd-button ref={ref} size="inherit" appearance="neutral-transparent" start-icon="plus" text={text} />;
}
