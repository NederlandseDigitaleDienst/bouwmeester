import { DetailSection } from '@/components/common/DetailSection';
import { Modal } from '@/components/common/Modal';
import { NlddButton } from '@/components/nldd/NlddButton';
import { useCallback, useEffect, useRef, useState } from 'react';
import { eventValue, useNlddEvent, useNlddValue } from '@/components/nldd/events';
import {
  getSignaalcontext,
  zetSignaalcontext,
} from '@/api/parlementairAbonnementen';

/**
 * De interne context die de prompts gebruiken om ruis te scheiden.
 *
 * Staat los van de beschrijving van het initiatief, en dat is de reden
 * dat dit veld bestaat: die beschrijving is publiek en vertelt een mens
 * wat het initiatief doet. Wat hier staat is afstelling van een
 * zoekmachine ("'fundament' is hier een projectnaam, niet de metafoor"),
 * en dat hoort niet op een publieke pagina.
 *
 * Eigen sectie in plaats van een uitklapper boven het termenveld: dit
 * geldt voor élke bron die signalen aandraagt, niet alleen voor
 * kamerstukken, en het is niet iets wat je bij elke term opnieuw doet.
 *
 * De sectie toont de eerste regels van wat er staat, niet alleen een
 * knop. Wat het model weet over dit dossier is precies wat je wil zien
 * zonder te klikken.
 */
export function SignaalcontextSection({ initiatiefId }: { initiatiefId: string }) {
  const [open, setOpen] = useState(false);
  const [tekst, setTekst] = useState('');
  const [origineel, setOrigineel] = useState('');
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [bewaard, setBewaard] = useState(false);
  const [laadfout, setLaadfout] = useState(false);

  useEffect(() => {
    let actueel = true;
    setLaadfout(false);
    getSignaalcontext(initiatiefId)
      .then((c) => {
        if (!actueel) return;
        setTekst(c.tekst);
        setOrigineel(c.tekst);
      })
      .catch(() => {
        // Zeggen, en niet laten bewerken: wie dan opslaat, schrijft over de
        // context heen die er wel is.
        if (actueel) setLaadfout(true);
      });
    return () => {
      actueel = false;
    };
  }, [initiatiefId]);

  const opslaan = useCallback(async () => {
    if (bezig) return;
    setBezig(true);
    setFout(null);
    try {
      const c = await zetSignaalcontext(initiatiefId, tekst);
      setTekst(c.tekst);
      setOrigineel(c.tekst);
      setBewaard(true);
      setOpen(false);
    } catch {
      setFout('Opslaan is niet gelukt.');
    } finally {
      setBezig(false);
    }
  }, [bezig, initiatiefId, tekst]);

  const gewijzigd = tekst !== origineel;

  return (
    <DetailSection
      onPage
      title="Uitleg voor de beoordeling"
      action={!laadfout && (
        <NlddButton
          variant="neutral-transparent"
          size="sm"
          startIcon={origineel ? 'pencil' : 'plus'}
          text={origineel ? 'Bewerken' : 'Toevoegen'}
          accessibleLabel={origineel ? 'Uitleg bewerken' : 'Uitleg toevoegen'}
          onClick={() => setOpen(true)}
        />
      )}
    >
      {laadfout ? (
        <nldd-banner variant="critical" size="sm" text="De uitleg is niet op te halen. Laad de pagina opnieuw." />
      ) : origineel ? (
        <nldd-text size="sm"><p>{eersteRegels(origineel)}</p></nldd-text>
      ) : (
        <nldd-text size="sm" color="secondary">
          <p>Vertel de assistent waar dit initiatief over gaat en wat er niet bij hoort. Nu ziet die alleen de zoekterm.</p>
        </nldd-text>
      )}
      {bewaard && (
        <nldd-text size="sm" color="secondary" role="status">
          <p>Opgeslagen. Geldt vanaf het volgende stuk dat binnenkomt.</p>
        </nldd-text>
      )}

      <Modal
        form
        dirty={gewijzigd}
        open={open}
        onClose={() => { setTekst(origineel); setOpen(false); setFout(null); }}
        dismissText="Annuleer"
        title="Uitleg voor de beoordeling"
        footer={<NlddButton text="Bewaar" onClick={opslaan} loading={bezig} disabled={!gewijzigd} />}
      >
        <nldd-container gap="16">
          {fout && <nldd-banner variant="critical" size="sm" text={fout} />}
          <ContextVeld
            value={tekst}
            onChange={(v) => {
              setTekst(v);
              setBewaard(false);
            }}
          />
          <nldd-text size="sm" color="secondary">
            <p>
              Geldt voor elke bron en staat niet op de publieke pagina. Zet hier geen vertrouwelijke informatie: deze
              tekst gaat naar een taalmodel.
            </p>
          </nldd-text>
        </nldd-container>
      </Modal>
    </DetailSection>
  );
}

/** De eerste regels, zodat de sectie toont wat het model weet. */
function eersteRegels(tekst: string): string {
  const plat = tekst.trim().replace(/\s+/g, ' ');
  return plat.length > 240 ? `${plat.slice(0, 240)}…` : plat;
}

/**
 * Het tekstveld zelf, met de waarde via een ref.
 *
 * Een web component neemt geen React-prop aan en vuurt een eigen event,
 * dus `value` en `input` lopen via `useNlddValue`/`useNlddEvent`, net als
 * bij `TermField`.
 */
function ContextVeld({
  value,
  onChange,
}: {
  value: string;
  onChange: (v: string) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  useNlddValue(ref, value);
  useNlddEvent(
    ref,
    'input',
    useCallback((e: Event) => onChange(eventValue(e)), [onChange]),
  );
  return (
    <nldd-multi-line-text-field
      ref={ref}
      rows={10}
      maxlength={4000}
      accessible-label="Uitleg voor de assistent"
      placeholder={
        'Bijvoorbeeld: "Fundament" is hier de naam van een project ' +
        '(Soevereine Overheidscloud). Niet relevant: "fundament" in ' +
        'figuurlijke zin, zoals "het fundament onder de begroting".'
      }
    />
  );
}
