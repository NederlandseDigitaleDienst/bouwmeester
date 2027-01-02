import { DetailSection } from '@/components/common/DetailSection';
import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useCallback, useEffect, useRef, useState } from 'react';
import { eventValue, useNlddEvent, useNlddValue } from '@/components/nldd/events';
import {
  createAbonnement,
  deleteAbonnement,
  getAbonnementen,
  getGekoppeldeKanalen,
  suggereerZoektermen,
  suggestieFoutmelding,
  updateAbonnement,
  type GekoppeldKanaal,
  type ParlementairAbonnement,
  type Zoektermsuggestie,
} from '@/api/parlementairAbonnementen';
import { Lijst, LijstRij } from '@/components/common/LijstRij';
import { formatDateShort } from '@/utils/dates';

/**
 * Zoektermen die dit initiatief volgt in nieuwe kamerstukken.
 *
 * Het vangnet staat bewust breed (recall boven precisie), dus de telling
 * per term is het stuurmiddel: een term die niets oplevert is zichtbaar,
 * en een term die vaak wordt weggeklikt ook. Er wordt niets automatisch
 * uitgezet — een term die zichzelf deactiveert levert stil
 * dekkingsverlies op, en dat is erger dan ruis.
 */
export function AbonnementenSection({ initiatiefId }: { initiatiefId: string }) {
  const [abonnementen, setAbonnementen] = useState<ParlementairAbonnement[]>([]);
  const [toevoegenOpen, setToevoegenOpen] = useState(false);
  const [nieuweTerm, setNieuweTerm] = useState('');
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);

  // Alleen het nieuwste verzoek mag de state schrijven. De modal wordt
  // hergebruikt tussen initiatieven, dus een traag antwoord van het vorige
  // initiatief kan anders over het nieuwe heen landen.
  const verzoekTeller = useRef(0);
  const gemonteerd = useRef(true);
  useEffect(() => {
    gemonteerd.current = true;
    return () => {
      gemonteerd.current = false;
    };
  }, []);

  const laden = useCallback(async () => {
    const mijnVerzoek = ++verzoekTeller.current;
    try {
      const data = await getAbonnementen(initiatiefId);
      if (gemonteerd.current && mijnVerzoek === verzoekTeller.current) {
        setAbonnementen(data);
      }
    } catch {
      if (gemonteerd.current && mijnVerzoek === verzoekTeller.current) {
        setFout('De zoektermen zijn niet op te halen.');
      }
    }
  }, [initiatiefId]);

  useEffect(() => {
    void laden();
  }, [laden]);

  // Waar de alerts landen. Zonder gekoppeld kanaal blijven ze in de
  // webapp, en dat hoort zichtbaar te zijn vóór iemand zoektermen instelt.
  const [kanalen, setKanalen] = useState<GekoppeldKanaal[] | null>(null);
  useEffect(() => {
    let actueel = true;
    getGekoppeldeKanalen(initiatiefId)
      .then((k) => actueel && setKanalen(k))
      .catch(() => actueel && setKanalen([]));
    return () => {
      actueel = false;
    };
  }, [initiatiefId]);

  const toevoegen = useCallback(async () => {
    // Een tweede klik terwijl de eerste nog loopt levert een 409 op over
    // een term die je zojuist zelf toevoegde. De backend vangt de botsing
    // netjes af, maar de melding is dan onbegrijpelijk.
    if (bezig) return;
    const term = nieuweTerm.trim();
    if (term.length < 3) {
      setFout('Een zoekterm heeft minstens drie tekens, anders vind je te veel.');
      return;
    }
    setBezig(true);
    setFout(null);
    try {
      await createAbonnement(initiatiefId, { term });
      setNieuweTerm('');
      setToevoegenOpen(false);
      await laden();
    } catch (e) {
      // 409 betekent: de term staat er al. Dat is geen fout van de
      // gebruiker maar informatie.
      const status = (e as { status?: number })?.status;
      setFout(
        status === 409
          ? 'Deze term wordt al gevolgd.'
          : 'Toevoegen is niet gelukt.',
      );
    } finally {
      setBezig(false);
    }
  }, [bezig, initiatiefId, laden, nieuweTerm]);

  // Welke rij een mutatie heeft lopen. Zonder dit vuurt een dubbelklik
  // twee PATCH-calls, en kunnen de antwoorden in omgekeerde volgorde
  // binnenkomen — dan staat de pil op het tegenovergestelde van wat de
  // server weet.
  const [bezigeRij, setBezigeRij] = useState<string | null>(null);
  const [suggesties, setSuggesties] = useState<Zoektermsuggestie[] | null>(null);
  // Los van `fout`: een mislukte aanvraag mag niet als "niets gevonden"
  // op het scherm komen. En de reden verschilt — te vaak gevraagd, geen
  // taalmodel, bron onbereikbaar — wat bepaalt of de lezer moet wachten,
  // iets moet instellen of het later opnieuw moet proberen.
  const [suggestieFout, setSuggestieFout] = useState<string | null>(null);
  const [suggestiesBezig, setSuggestiesBezig] = useState(false);

  const haalSuggesties = useCallback(async () => {
    setSuggestiesBezig(true);
    setFout(null);
    setSuggestieFout(null);
    try {
      setSuggesties(await suggereerZoektermen(initiatiefId));
    } catch (e) {
      // De meting doet verzoeken aan een server van derden en een
      // LLM-call; als daar iets misgaat is dat geen reden om de rest van
      // het paneel onbruikbaar te maken.
      setSuggestieFout(suggestieFoutmelding(e));
      setSuggesties([]);
    } finally {
      setSuggestiesBezig(false);
    }
  }, [initiatiefId]);

  const voegSuggestieToe = useCallback(
    async (suggestie: Zoektermsuggestie) => {
      setFout(null);
      try {
        await createAbonnement(initiatiefId, { term: suggestie.term });
        setSuggesties((huidig) =>
          (huidig || []).filter((s) => s.term !== suggestie.term),
        );
        await laden();
      } catch {
        setFout(`'${suggestie.term}' toevoegen is niet gelukt.`);
      }
    },
    [initiatiefId, laden],
  );

  const schakel = useCallback(
    async (abonnement: ParlementairAbonnement) => {
      if (bezigeRij) return;
      setBezigeRij(abonnement.id);
      setFout(null);
      try {
        await updateAbonnement(initiatiefId, abonnement.id, {
          actief: !abonnement.actief,
        });
        await laden();
      } catch {
        setFout(`'${abonnement.term}' aanpassen is niet gelukt.`);
      } finally {
        setBezigeRij(null);
      }
    },
    [bezigeRij, initiatiefId, laden],
  );

  const zetDrempel = useCallback(
    async (abonnement: ParlementairAbonnement, waarde: number) => {
      if (bezigeRij) return;
      setBezigeRij(abonnement.id);
      setFout(null);
      try {
        await updateAbonnement(initiatiefId, abonnement.id, {
          minimum_relevantie: waarde,
        });
        await laden();
      } catch {
        setFout(`De drempel van '${abonnement.term}' aanpassen is niet gelukt.`);
      } finally {
        setBezigeRij(null);
      }
    },
    [bezigeRij, initiatiefId, laden],
  );

  const verwijder = useCallback(
    async (abonnement: ParlementairAbonnement) => {
      if (bezigeRij) return;
      setBezigeRij(abonnement.id);
      setFout(null);
      try {
        await deleteAbonnement(initiatiefId, abonnement.id);
        await laden();
      } catch {
        setFout(`'${abonnement.term}' verwijderen is niet gelukt.`);
      } finally {
        setBezigeRij(null);
      }
    },
    [bezigeRij, initiatiefId, laden],
  );

  return (
    <DetailSection
      onPage
      title="Zoektermen"
      count={abonnementen.length}
      action={
        <NlddButton variant="neutral-transparent" size="sm" startIcon="plus" text="Toevoegen" accessibleLabel="Zoekterm toevoegen" onClick={() => { setFout(null); setToevoegenOpen(true); }} />
      }
    >
      <nldd-text size="sm" color="secondary">
        <p>
          {abonnementen.length > 0
            ? 'Waar we op letten in Kamerstukken, nieuws en bekendmakingen. Wordt een term vaak weggeklikt, dan is hij waarschijnlijk te breed.'
            : 'Volg een term, zoals de naam van dit initiatief, in Kamerstukken, nieuws en bekendmakingen.'}
        </p>
      </nldd-text>
      {fout && !toevoegenOpen && <nldd-banner variant="critical" size="sm" text={fout} />}
      {abonnementen.length > 0 && (
        <Lijst rijen={abonnementen} label="Gevolgde zoektermen" wat="zoektermen">
          {(a) => (
            <AbonnementRij
              key={a.id}
              abonnement={a}
              bezig={bezigeRij === a.id}
              onToggle={() => schakel(a)}
              onDelete={() => verwijder(a)}
              onDrempel={(waarde) => zetDrempel(a, waarde)}
            />
          )}
        </Lijst>
      )}
      {abonnementen.length > 0 && <Bezorging kanalen={kanalen} />}

      <Modal
        form
        dirty={!!nieuweTerm.trim()}
        open={toevoegenOpen}
        onClose={() => { setToevoegenOpen(false); setNieuweTerm(''); setSuggesties(null); setSuggestieFout(null); setFout(null); }}
        dismissText="Annuleer"
        title="Zoekterm toevoegen"
        footer={<NlddButton text="Volg" onClick={toevoegen} loading={bezig} />}
      >
        <nldd-container gap="16">
          <TermField value={nieuweTerm} onChange={setNieuweTerm} onSubmit={toevoegen} />
          {fout && <nldd-banner variant="critical" size="sm" text={fout} />}
          <nldd-text size="sm" color="secondary">
            <p>
              We zoeken in de volledige tekst van nieuwe Kamerstukken, met bijlagen en beslisnota&apos;s, en van
              bekendmakingen. Van nieuws lezen we de titel en de intro.
            </p>
          </nldd-text>
          {abonnementen.length > 0 && suggesties === null && (
            <nldd-container layout="row">
              <NlddButton variant="secondary" size="sm" startIcon="ai" text="Toon suggesties" loading={suggestiesBezig} onClick={haalSuggesties} />
            </nldd-container>
          )}
          {suggesties !== null && (
            <SuggestieLijst
              suggesties={suggesties}
              foutmelding={suggestieFout}
              onToevoegen={voegSuggestieToe}
              onSluiten={() => {
                setSuggesties(null);
                setSuggestieFout(null);
              }}
            />
          )}
        </nldd-container>
      </Modal>
    </DetailSection>
  );
}

/**
 * Waar de alerts van dit initiatief naartoe gaan.
 *
 * Dit stond eerst als belofte in de inleiding ("verschijnen in de
 * gekoppelde Mattermost-kanalen"), maar die kanalen kunnen er niet zijn.
 * Dan landen de treffers alleen in de webapp, en dat is iets anders dan
 * wat de tekst suggereerde.
 */
function Bezorging({ kanalen }: { kanalen: GekoppeldKanaal[] | null }) {
  if (kanalen === null) return null;

  if (kanalen.length === 0) {
    return (
      <nldd-banner
        variant="warning"
        size="sm"
        text="Dit initiatief heeft geen gekoppeld Mattermost-kanaal"
        supporting-text={
          'Wat we vinden zie je hier, maar er gaat geen bericht uit. ' + 'Koppel er een onder Mattermost-kanalen.'
        }
      />
    );
  }

  const namen = kanalen
    .map((k) => `~${k.channel_name}`)
    .join(', ');
  return (
    <nldd-text size="xs" color="secondary">
      <p>Berichten gaan naar {kanalen.length === 1 ? 'kanaal' : 'de kanalen'} {namen}.</p>
    </nldd-text>
  );
}

/**
 * Voorgestelde zoektermen, met wat ze bij de bron opleveren.
 *
 * Het getal dat telt is `nieuwe_treffers`: een term die alleen dubbelt met
 * wat je al volgt voegt niets toe, hoeveel treffers hij ook heeft. Bij een
 * meting leverden vijf van de zes voorgestelde termen nul stukken op, dus
 * zonder deze getallen zou je vooral ruis aanzetten.
 */
function SuggestieLijst({
  suggesties,
  foutmelding,
  onToevoegen,
  onSluiten,
}: {
  suggesties: Zoektermsuggestie[];
  foutmelding: string | null;
  onToevoegen: (s: Zoektermsuggestie) => void;
  onSluiten: () => void;
}) {
  if (suggesties.length === 0) {
    // De knop staat onder de banner, niet ernaast: een `nldd-banner` in
    // een rij-container neemt de volle breedte en duwt een buurelement
    // buiten de modal. Verticaal stapelen houdt beide binnen beeld, ook
    // op telefoonbreedte.
    //
    // Geen `dismissible` op de banner zelf: die knop dispatcht alleen een
    // event en verwacht dat de consument de banner verbergt. Zonder
    // handler blijft hij staan en lijkt de X stuk.
    return (
      <nldd-container gap="8">
        <nldd-banner
          variant={foutmelding ? 'warning' : 'neutral'}
          size="sm"
          text={foutmelding ?? 'Geen aanvullende zoektermen gevonden.'}
          supporting-text={
            foutmelding
              ? undefined
              : 'Wat je al volgt, dekt het onderwerp goed.'
          }
        />
        <nldd-container layout="row">
          <nldd-button
            appearance="neutral-transparent"
            size="xs"
            text="Sluit"
            onClick={onSluiten}
          />
        </nldd-container>
      </nldd-container>
    );
  }

  return (
    <nldd-card>
      <nldd-container gap="8" padding="16">
        <nldd-container
          layout="row"
          gap="8"
          vertical-alignment="center"
          width="full"
          min-width="0"
        >
          {/* De tekst vult de rij, zodat de knop erachter rechts komt.
              `space-between` bestaat niet op nldd-container: die kent
              alleen left|center|right, en een onbekende waarde faalt
              stil omdat het type te ruim is om hem te vangen. */}
          <nldd-container grow width="0">
            <nldd-text size="xs" weight="bold">
              <p>Voorgestelde zoektermen</p>
            </nldd-text>
          </nldd-container>
          {/* Geen `width="fit-content"`-wrapper: die klapt dicht zonder
              min-width (zie de nldd-markup-hook). De knop bepaalt zijn
              eigen breedte en de ouder duwt hem naar rechts. */}
          <nldd-button
            appearance="neutral-transparent"
            size="xs"
            text="Sluit"
            onClick={onSluiten}
          />
        </nldd-container>
        <nldd-text size="xs" color="secondary">
          <p>
            De aantallen zijn gemeten bij de bron. &quot;Nieuw&quot; telt alleen
            stukken die je huidige termen nog niet vinden; een term zonder
            nieuwe treffers kan alsnog nuttig zijn als je een van je andere
            termen later weghaalt.
          </p>
        </nldd-text>
        {suggesties.map((s) => (
          <nldd-container key={s.term} layout="row" gap="8" vertical-alignment="center">
            <nldd-container grow width="0" gap="2">
              <nldd-container layout="wrap" gap="6" vertical-alignment="center">
                <nldd-text size="xs" weight="bold">
                  <p>{s.term}</p>
                </nldd-text>
                <nldd-text size="xs" color="secondary">
                  <p>{s.treffers === 1 ? '1 treffer' : `${s.treffers} treffers`}</p>
                </nldd-text>
                {s.nieuwe_treffers > 0 ? (
                  <nldd-tag
                    size="sm"
                    color="groen"
                    text={`${s.nieuwe_treffers} nieuw`}
                  />
                ) : (
                  <nldd-text size="xs" color="secondary">
                    <p>· geen nieuwe</p>
                  </nldd-text>
                )}
              </nldd-container>
              <nldd-text size="xs" color="secondary">
                <p>{s.reden}</p>
              </nldd-text>
            </nldd-container>
            <nldd-button
              appearance="secondary"
              size="sm"
              text="Volg"
              accessible-label={`Volg ${s.term}`}
              onClick={() => onToevoegen(s)}
            />
          </nldd-container>
        ))}
      </nldd-container>
    </nldd-card>
  );
}

/** Een controlled `nldd-text-field` voor een nieuwe zoekterm. */
function TermField({
  value,
  onChange,
  onSubmit,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddValue(ref, value);
  useNlddEvent(
    ref,
    'input',
    useCallback((e: Event) => onChange(eventValue(e)), [onChange]),
  );
  useNlddEvent(
    ref,
    'keydown',
    useCallback(
      (e: Event) => {
        if ((e as KeyboardEvent).key === 'Enter') {
          e.preventDefault();
          onSubmit();
        }
      },
      [onSubmit],
    ),
  );
  return (
    <nldd-text-field
      ref={ref}
      placeholder="Bijvoorbeeld: Nederlandse Digitale Dienst"
      accessible-label="Nieuwe zoekterm"
    />
  );
}

interface AbonnementRowProps {
  abonnement: ParlementairAbonnement;
  bezig: boolean;
  onToggle: () => void;
  onDelete: () => void;
  onDrempel: (waarde: number) => void;
}

/** Een gevolgde zoekterm; pauzeren, de drempel en verwijderen staan in het menu. */
function AbonnementRij({ abonnement, bezig, onToggle, onDelete, onDrempel }: AbonnementRowProps) {
  const drempel = dichtstbijzijnde(abonnement.minimum_relevantie);
  return (
    <LijstRij
      titel={abonnement.term}
      feiten={[
        abonnement.treffers === 1 ? '1 treffer' : `${abonnement.treffers} treffers`,
        abonnement.weggeklikt_totaal > 0 && `${abonnement.weggeklikt_totaal} weggeklikt`,
        abonnement.laatste_treffer_op && `laatste ${formatDateShort(abonnement.laatste_treffer_op)}`,
        // Normaal is de regel; alleen wat afwijkt zegt iets.
        drempel !== STANDAARD_DREMPEL && `Drempel: ${DREMPELS.find((d) => d.waarde === drempel)?.label.toLowerCase()}`,
      ]}
      status={abonnement.actief ? null : { tekst: 'Gepauzeerd', kleur: 'coolgray' }}
      gedempt={!abonnement.actief}
      acties={[
        {
          text: abonnement.actief ? 'Pauzeer' : 'Hervat',
          icon: abonnement.actief ? 'media-pause' : 'media-play',
          disabled: bezig,
          onSelect: onToggle,
        },
        ...DREMPELS.filter((d) => d.waarde !== drempel).map((d) => ({
          text: `Drempel: ${d.label.toLowerCase()}`,
          icon: 'filter',
          disabled: bezig,
          onSelect: () => onDrempel(d.waarde),
        })),
        { text: 'Verwijderen', icon: 'trash', destructive: true, disabled: bezig, onSelect: onDelete },
      ]}
    />
  );
}

/**
 * Hoe streng een term filtert, in woorden in plaats van in een getal.
 *
 * De schaal is 0-100 en niemand kan daar een zinnig getal bij bedenken.
 * Drie keuzes dekken wat er in de praktijk nodig is: een smalle term wil
 * je ongefilterd, een brede term als "Fundament" (90 treffers) juist niet.
 *
 * De waarden komen uit een meting over 146 beoordeelde stukken: twintig
 * stukken scoorden tussen 10 en 19 en geen van alle ging over de NLDD,
 * en het echte werk begint pas bij 40.
 */
const DREMPELS = [
  { waarde: 0, label: 'Alles tonen' },
  { waarde: 20, label: 'Normaal' },
  { waarde: 40, label: 'Alleen relevante' },
] as const;

const STANDAARD_DREMPEL = 20;

/**
 * De keuze die het dichtst bij de opgeslagen waarde ligt.
 *
 * De database kan elk getal 0-100 dragen (de API accepteert dat), dus de
 * keuze zou leeg staan bij een waarde die niet exact in de lijst
 * voorkomt. Puur voor de weergave: er wordt alleen iets opgeslagen als de
 * gebruiker zelf kiest, dus een bewust gezette 35 blijft 35 tot iemand
 * hem aanraakt.
 */
function dichtstbijzijnde(waarde: number): number {
  return DREMPELS.reduce((beste, d) =>
    Math.abs(d.waarde - waarde) < Math.abs(beste.waarde - waarde) ? d : beste,
  ).waarde;
}
